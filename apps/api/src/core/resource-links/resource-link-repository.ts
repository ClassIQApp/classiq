import type { ResourceLink, ResourcePage, StoredResourceLink, TranscriptSection } from "./model.ts";

export interface LinkInputs {
    /** The indexed transcript's content hash, or undefined when the lecture has no indexed transcript. */
    readonly transcriptHash?: string;
    /** `resourceId:contentHash` for every indexed resource in the course, in id order. */
    readonly resources: readonly string[];
}

export interface LinkCandidates {
    readonly sections: readonly TranscriptSection[];
    readonly pages: readonly ResourcePage[];
}

export interface StoredLinks {
    readonly inputsHash: string;
    readonly links: readonly StoredResourceLink[];
}

export interface ResourceLinkRepository {
    /** What the lecture's links depend on; throws `not_found` when the lecture isn't in the course. */
    inputs(courseId: string, lectureId: string): Promise<LinkInputs>;
    candidates(courseId: string, lectureId: string): Promise<LinkCandidates>;
    stored(courseId: string, lectureId: string): Promise<StoredLinks | undefined>;
    replace(courseId: string, lectureId: string, inputsHash: string, links: readonly ResourceLink[]): Promise<void>;
}
