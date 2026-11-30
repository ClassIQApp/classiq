import { ResourceLinkError } from "./errors.ts";
import type { LinkedSection, ResourceLinks, StoredResourceLink } from "./model.ts";
import { LINKING_VERSION, linkSections, type LinkingOptions } from "./relatedness.ts";
import type { LinkInputs, ResourceLinkRepository } from "./resource-link-repository.ts";
import { createHash } from "node:crypto";

const id = /^[1-9]\d{0,9}$/;

export function fingerprint(inputs: LinkInputs) {
    return createHash("sha256")
        .update(JSON.stringify({ version: LINKING_VERSION, transcript: inputs.transcriptHash, resources: inputs.resources }))
        .digest("hex");
}

function groupBySection(links: readonly StoredResourceLink[]): LinkedSection[] {
    const sections: { startSeconds: number; endSeconds: number; resources: LinkedSection["resources"][number][] }[] = [];

    for (const link of links) {
        let section = sections.at(-1);

        if (!section || section.startSeconds !== link.startSeconds || section.endSeconds !== link.endSeconds) {
            section = { startSeconds: link.startSeconds, endSeconds: link.endSeconds, resources: [] };
            sections.push(section);
        }

        section.resources.push({
            resourceId: link.resourceId,
            title: link.title,
            ...(link.pageNumber === undefined ? {} : { pageNumber: link.pageNumber }),
            score: link.score,
        });
    }

    return sections;
}

/**
 * Links a lecture's transcript sections to related course resources. Links are computed on first request and
 * stored; they are reused until the transcript or the course's indexed resources change, then recomputed.
 */
export class ResourceLinkService {
    constructor(
        private readonly repository: ResourceLinkRepository,
        private readonly options: LinkingOptions = {},
    ) {}

    async linksFor(courseId: string, lectureId: string): Promise<ResourceLinks> {
        if (!id.test(courseId) || !id.test(lectureId)) {
            throw new ResourceLinkError("invalid_reference");
        }

        const inputs = await this.repository.inputs(courseId, lectureId);

        if (inputs.transcriptHash === undefined) {
            return { status: "no_transcript", items: [] };
        }

        const inputsHash = fingerprint(inputs);
        const stored = await this.repository.stored(courseId, lectureId);

        if (stored?.inputsHash !== inputsHash) {
            const { sections, pages } = await this.repository.candidates(courseId, lectureId);

            await this.repository.replace(courseId, lectureId, inputsHash, linkSections(sections, pages, this.options));
        }

        const current = stored?.inputsHash === inputsHash ? stored : await this.repository.stored(courseId, lectureId);

        return { status: "linked", items: groupBySection(current?.links ?? []) };
    }
}
