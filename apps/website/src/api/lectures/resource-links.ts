import type { ApiFetch } from "../auth/client";
import { lecturePath } from "./processing";

export interface LinkedResource {
    resourceId: string;
    title: string;
    pageNumber?: number;
    score: number;
}

/** A stretch of the transcript and the course resources most related to it. */
export interface LinkedSection {
    startSeconds: number;
    endSeconds: number;
    resources: LinkedResource[];
}

export type ResourceLinks = { status: "no_transcript"; items: [] } | { status: "linked"; items: LinkedSection[] };

export async function fetchResourceLinks(
    request: ApiFetch,
    courseId: string,
    lectureId: string,
    signal?: AbortSignal,
): Promise<ResourceLinks> {
    const response = await request(`${lecturePath(courseId, lectureId)}/resource-links`, { signal });

    return response.json();
}
