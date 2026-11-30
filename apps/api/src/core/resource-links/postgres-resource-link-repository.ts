import { ResourceLinkError } from "./errors.ts";
import type { ResourceLink, ResourcePage, StoredResourceLink, TranscriptSection } from "./model.ts";
import type { LinkCandidates, LinkInputs, ResourceLinkRepository, StoredLinks } from "./resource-link-repository.ts";
import type { Pool } from "pg";

/** Resource pages considered for one lecture; a course with more indexed pages links against the first ones. */
const MAX_PAGES = 5000;

interface InputsRow {
    transcript_hash: string | null;
    resources: string[];
}

interface SectionRow {
    start_seconds: number;
    end_seconds: number;
    content: string;
}

interface PageRow {
    resource_id: number;
    page_number: number | null;
    attached: boolean;
    content: string;
}

interface LinkRow {
    start_seconds: number;
    end_seconds: number;
    resource_id: number;
    page_number: number | null;
    score: number;
    title: string;
}

export class PostgresResourceLinkRepository implements ResourceLinkRepository {
    constructor(private readonly db: Pool) {}

    async inputs(courseId: string, lectureId: string): Promise<LinkInputs> {
        const result = await this.db.query<InputsRow>(
            `
            SELECT
                (SELECT content_hash FROM content_sources
                    WHERE course_id = $1 AND lecture_id = $2 AND kind = 'transcript' AND status = 'indexed') AS transcript_hash,
                COALESCE(
                    (SELECT array_agg(resource_id || ':' || content_hash ORDER BY resource_id) FROM content_sources
                        WHERE course_id = $1 AND kind = 'resource' AND status = 'indexed'),
                    '{}'
                ) AS resources
            FROM lectures
            WHERE fk_course_id = $1 AND id = $2
            `,
            [courseId, lectureId],
        );
        const row = result.rows[0];

        if (!row) {
            throw new ResourceLinkError("not_found");
        }

        return {
            ...(row.transcript_hash === null ? {} : { transcriptHash: row.transcript_hash }),
            resources: row.resources,
        };
    }

    async candidates(courseId: string, lectureId: string): Promise<LinkCandidates> {
        const sections = await this.db.query<SectionRow>(
            `
            SELECT chunk.start_seconds, chunk.end_seconds, chunk.content
            FROM content_chunks AS chunk
            JOIN content_sources AS source ON source.id = chunk.source_id
            WHERE source.course_id = $1 AND source.lecture_id = $2 AND source.kind = 'transcript' AND source.status = 'indexed'
            ORDER BY chunk.position
            `,
            [courseId, lectureId],
        );
        const pages = await this.db.query<PageRow>(
            `
            SELECT
                source.resource_id,
                chunk.page_number,
                bool_or(COALESCE(resource.fk_lecture_id = $2, false)) AS attached,
                string_agg(chunk.content, ' ' ORDER BY chunk.position) AS content
            FROM content_chunks AS chunk
            JOIN content_sources AS source ON source.id = chunk.source_id
            JOIN course_resources AS resource ON resource.id = source.resource_id
            WHERE source.course_id = $1 AND source.kind = 'resource' AND source.status = 'indexed'
            GROUP BY source.resource_id, chunk.page_number
            ORDER BY source.resource_id, chunk.page_number
            LIMIT ${MAX_PAGES}
            `,
            [courseId, lectureId],
        );

        return {
            sections: sections.rows.map((row): TranscriptSection => ({
                startSeconds: row.start_seconds,
                endSeconds: row.end_seconds,
                content: row.content,
            })),
            pages: pages.rows.map((row): ResourcePage => ({
                resourceId: String(row.resource_id),
                ...(row.page_number === null ? {} : { pageNumber: row.page_number }),
                attachedToLecture: row.attached,
                content: row.content,
            })),
        };
    }

    async stored(courseId: string, lectureId: string): Promise<StoredLinks | undefined> {
        const set = await this.db.query<{ inputs_hash: string }>(
            "SELECT inputs_hash FROM transcript_resource_link_sets WHERE course_id = $1 AND lecture_id = $2",
            [courseId, lectureId],
        );
        const inputsHash = set.rows[0]?.inputs_hash;

        if (inputsHash === undefined) {
            return undefined;
        }

        const links = await this.db.query<LinkRow>(
            `
            SELECT link.start_seconds, link.end_seconds, link.resource_id, link.page_number, link.score, COALESCE(resource.name, '') AS title
            FROM transcript_resource_links AS link
            JOIN course_resources AS resource ON resource.fk_course_id = link.course_id AND resource.id = link.resource_id
            WHERE link.course_id = $1 AND link.lecture_id = $2
            ORDER BY link.start_seconds, link.rank
            `,
            [courseId, lectureId],
        );

        return {
            inputsHash,
            links: links.rows.map((row): StoredResourceLink => ({
                startSeconds: row.start_seconds,
                endSeconds: row.end_seconds,
                resourceId: String(row.resource_id),
                ...(row.page_number === null ? {} : { pageNumber: row.page_number }),
                score: row.score,
                title: row.title,
            })),
        };
    }

    async replace(courseId: string, lectureId: string, inputsHash: string, links: readonly ResourceLink[]): Promise<void> {
        // links arrive grouped by section, best first; rank restarts at 0 for each section
        const ranks: number[] = [];

        for (const [index, link] of links.entries()) {
            const previous = links[index - 1];
            const sameSection = previous?.startSeconds === link.startSeconds && previous.endSeconds === link.endSeconds;

            ranks.push(sameSection ? ranks[index - 1]! + 1 : 0);
        }

        const client = await this.db.connect();

        try {
            await client.query("BEGIN");
            // concurrent recomputes for one lecture would otherwise both delete nothing and insert twice
            await client.query("SELECT pg_advisory_xact_lock(hashtext('transcript_resource_links'), $1::int)", [lectureId]);
            await client.query(
                `
                INSERT INTO transcript_resource_link_sets (lecture_id, course_id, inputs_hash)
                VALUES ($2, $1, $3)
                ON CONFLICT (lecture_id) DO UPDATE SET inputs_hash = EXCLUDED.inputs_hash, computed_at = now()
                WHERE transcript_resource_link_sets.course_id = EXCLUDED.course_id
                `,
                [courseId, lectureId, inputsHash],
            );
            await client.query("DELETE FROM transcript_resource_links WHERE course_id = $1 AND lecture_id = $2", [courseId, lectureId]);
            await client.query(
                `
                INSERT INTO transcript_resource_links (course_id, lecture_id, start_seconds, end_seconds, resource_id, page_number, score, rank)
                SELECT $1, $2, link.start_seconds, link.end_seconds, link.resource_id, link.page_number, link.score, link.rank
                FROM unnest($3::float8[], $4::float8[], $5::int[], $6::int[], $7::real[], $8::int[])
                    AS link(start_seconds, end_seconds, resource_id, page_number, score, rank)
                `,
                [
                    courseId,
                    lectureId,
                    links.map((link) => link.startSeconds),
                    links.map((link) => link.endSeconds),
                    links.map((link) => link.resourceId),
                    links.map((link) => link.pageNumber ?? null),
                    links.map((link) => link.score),
                    ranks,
                ],
            );
            await client.query("COMMIT");
        } catch (error) {
            // a foreign key failure means the lecture or a resource was deleted mid-computation; the next request recomputes
            await client.query("ROLLBACK");

            throw error;
        } finally {
            client.release();
        }
    }
}
