/** A stretch of a lecture's transcript, taken from its indexed chunks. */
export interface TranscriptSection {
    readonly startSeconds: number;
    readonly endSeconds: number;
    readonly content: string;
}

/** The indexed text of one resource page (or the whole resource when it has no pages). */
export interface ResourcePage {
    readonly resourceId: string;
    readonly pageNumber?: number;
    readonly attachedToLecture: boolean;
    readonly content: string;
}

/** A transcript time range linked to the resource page it relates to most. */
export interface ResourceLink {
    readonly startSeconds: number;
    readonly endSeconds: number;
    readonly resourceId: string;
    readonly pageNumber?: number;
    readonly score: number;
}

export interface StoredResourceLink extends ResourceLink {
    readonly title: string;
}

export interface LinkedResource {
    readonly resourceId: string;
    readonly title: string;
    readonly pageNumber?: number;
    readonly score: number;
}

export interface LinkedSection {
    readonly startSeconds: number;
    readonly endSeconds: number;
    readonly resources: readonly LinkedResource[];
}

export type ResourceLinks =
    | { readonly status: "no_transcript"; readonly items: readonly [] }
    | { readonly status: "linked"; readonly items: readonly LinkedSection[] };
