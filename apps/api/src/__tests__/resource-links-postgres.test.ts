import { ContentIndexService } from "../core/content-index/content-index-service.ts";
import { PostgresContentIndexRepository } from "../core/content-index/postgres-content-index-repository.ts";
import { PostgresResourceLinkRepository } from "../core/resource-links/postgres-resource-link-repository.ts";
import { ResourceLinkService } from "../core/resource-links/resource-link-service.ts";
import { runMigrations } from "../db/migrate.ts";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const testUrl = process.env.TEST_UPLOAD_DATABASE_URL;

const schedulingTalk =
    "Today we're talking about CPU scheduling. The scheduler decides which process runs next. Shortest job first picks the process with the shortest CPU burst, which minimizes average waiting time. Round robin gives every process a fixed time quantum and preempts it when the quantum expires.";

const deadlockTalk =
    "Now deadlock. A deadlock happens when processes hold resources and wait for each other in a cycle. The four conditions are mutual exclusion, hold and wait, no preemption and circular wait. The banker's algorithm avoids deadlock by keeping the system in a safe state.";

const schedulingNotes =
    "CPU scheduling algorithms. Shortest job first selects the process with the shortest next CPU burst and gives the minimum average waiting time. Round robin assigns each process a time quantum and preempts it when the quantum expires.";

const deadlockNotes =
    "Deadlock characterization. Four necessary conditions: mutual exclusion, hold and wait, no preemption, circular wait. The banker's algorithm grants a request only if the system remains in a safe state.";

describe.skipIf(!testUrl)("Postgres transcript resource links", () => {
    const schema = `resource_links_test_${randomUUID().replaceAll("-", "")}`;
    const db = new Pool({ connectionString: testUrl, options: `-c search_path=${schema}` });
    const index = new ContentIndexService(new PostgresContentIndexRepository(db));
    const links = new ResourceLinkService(new PostgresResourceLinkRepository(db));
    let courseId: string;
    let otherCourseId: string;
    let lectureId: string;
    let silentLectureId: string;
    let notesId: string;
    let slidesId: string;

    async function addResource(course: string, name: string, lecture: string | null = null) {
        const result = await db.query<{ id: number }>(
            "INSERT INTO course_resources (fk_course_id, fk_lecture_id, name) VALUES ($1, $2, $3) RETURNING id",
            [course, lecture, name],
        );

        return String(result.rows[0]!.id);
    }

    async function computedAt() {
        const result = await db.query<{ computed_at: Date }>(
            "SELECT computed_at FROM transcript_resource_link_sets WHERE lecture_id = $1",
            [lectureId],
        );

        return result.rows[0]?.computed_at.getTime();
    }

    beforeAll(async () => {
        await db.query(`CREATE SCHEMA ${schema}`);
        await runMigrations(db);

        const courses = await db.query<{ id: number }>(
            "INSERT INTO courses (name, slug) VALUES ('Operating Systems', 'os'), ('Biology', 'bio') RETURNING id",
        );

        courseId = String(courses.rows[0]!.id);
        otherCourseId = String(courses.rows[1]!.id);

        const lectures = await db.query<{ id: number }>(
            "INSERT INTO lectures (fk_course_id, title) VALUES ($1, 'Scheduling and deadlock'), ($1, 'Not yet recorded') RETURNING id",
            [courseId],
        );

        lectureId = String(lectures.rows[0]!.id);
        silentLectureId = String(lectures.rows[1]!.id);

        notesId = await addResource(courseId, "os-notes.pdf", lectureId);
        slidesId = await addResource(courseId, "week-5-slides.pdf");

        await index.indexSource({ kind: "transcript", courseId, lectureId }, [
            { text: schedulingTalk, startSeconds: 0, endSeconds: 140 },
            { text: deadlockTalk, startSeconds: 140, endSeconds: 290 },
        ]);
        await index.indexSource({ kind: "resource", courseId, resourceId: notesId }, [
            { text: "Course overview and grading policy for the semester, office hours and textbook.", pageNumber: 1 },
            { text: schedulingNotes, pageNumber: 4 },
        ]);
    }, 60_000);

    afterAll(async () => {
        await db.query(`DROP SCHEMA ${schema} CASCADE`);
        await db.end();
    });

    it("links each transcript section to the related resource page, keeping both locations", async () => {
        const result = await links.linksFor(courseId, lectureId);

        expect(result).toEqual({
            status: "linked",
            items: [
                {
                    startSeconds: 0,
                    endSeconds: expect.any(Number),
                    resources: [{ resourceId: notesId, title: "os-notes.pdf", pageNumber: 4, score: expect.any(Number) }],
                },
            ],
        });
    });

    it("reuses stored links while nothing changes", async () => {
        const before = await computedAt();

        await links.linksFor(courseId, lectureId);

        expect(await computedAt()).toBe(before);
    });

    it("recomputes when a related resource is indexed", async () => {
        await index.indexSource({ kind: "resource", courseId, resourceId: slidesId }, [{ text: deadlockNotes, pageNumber: 9 }]);

        const result = await links.linksFor(courseId, lectureId);

        const linked = result.items.flatMap((section) => section.resources.map((resource) => `${resource.title} p.${resource.pageNumber}`));

        expect(linked.toSorted()).toEqual(["os-notes.pdf p.4", "week-5-slides.pdf p.9"]);
    });

    it("drops links to a deleted resource, and recomputes without it", async () => {
        await db.query("DELETE FROM course_resources WHERE id = $1", [slidesId]);

        const stored = await new PostgresResourceLinkRepository(db).stored(courseId, lectureId);

        const recomputed = await links.linksFor(courseId, lectureId);

        expect(stored?.links.map((link) => link.resourceId)).toEqual([notesId]);
        expect(recomputed.items.flatMap((section) => section.resources.map((resource) => resource.resourceId))).toEqual([notesId]);
    });

    it("stops linking a resource whose indexing failed", async () => {
        await index.markFailed({ kind: "resource", courseId, resourceId: notesId }, "Could not read the PDF");

        await expect(links.linksFor(courseId, lectureId)).resolves.toEqual({ status: "linked", items: [] });
    });

    it("reports lectures without a transcript, and never reaches across courses", async () => {
        await expect(links.linksFor(courseId, silentLectureId)).resolves.toEqual({ status: "no_transcript", items: [] });
        await expect(links.linksFor(otherCourseId, lectureId)).rejects.toMatchObject({ code: "not_found" });
    });
});
