import { IGNORED_WORDS } from "../qa/search-query.ts";
import type { ResourceLink, ResourcePage, TranscriptSection } from "./model.ts";

/** Bump when matching changes, so stored links are recomputed with the new method. */
export const LINKING_VERSION = 1;

export interface LinkingOptions {
    /** The lowest cosine similarity that counts as related. */
    minScore?: number;
    /** A section's extra links must score at least this fraction of its best one, so tangential pages are dropped. */
    relativeScore?: number;
    /** How many resources to link from one transcript section. */
    maxResourcesPerSection?: number;
    /** Multiplier for pages of resources attached to the lecture itself. */
    attachedBoost?: number;
    /** Sections and pages with fewer distinct terms than this are too short to match reliably. */
    minTerms?: number;
}

const DEFAULT_OPTIONS: Required<LinkingOptions> = {
    minScore: 0.15,
    relativeScore: 0.5,
    maxResourcesPerSection: 3,
    attachedBoost: 1.15,
    minTerms: 8,
};

/** Spoken filler that carries no topic, on top of the stop words used for search. */
const FILLER_WORDS: ReadonlySet<string> = new Set(
    "actually alright anyway basically gonna going got just know kind like look okay really right sort stuff thing things think want well yeah yes".split(
        " ",
    ),
);

type TermVector = Map<string, number>;

function normalize(word: string) {
    if (word.length > 4 && word.endsWith("ies")) {
        return `${word.slice(0, -3)}y`;
    }

    if (word.length > 5 && /(?:ss|sh|ch|x)es$/.test(word)) {
        return word.slice(0, -2);
    }

    if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") && !word.endsWith("us") && !word.endsWith("is")) {
        return word.slice(0, -1);
    }

    return word;
}

export function tokenize(text: string): string[] {
    const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

    return words
        .filter((word) => word.length >= 3 && !/^\p{N}+$/u.test(word) && !IGNORED_WORDS.has(word) && !FILLER_WORDS.has(word))
        .map((word) => normalize(word));
}

function termCounts(text: string): TermVector {
    const counts: TermVector = new Map();

    for (const term of tokenize(text)) {
        counts.set(term, (counts.get(term) ?? 0) + 1);
    }

    return counts;
}

function weigh(counts: TermVector, idf: ReadonlyMap<string, number>): TermVector {
    const vector: TermVector = new Map();
    let squares = 0;

    for (const [term, count] of counts) {
        const weight = (1 + Math.log(count)) * (idf.get(term) ?? 0);

        if (weight > 0) {
            vector.set(term, weight);
            squares += weight * weight;
        }
    }

    const length = Math.sqrt(squares);

    for (const [term, weight] of vector) {
        vector.set(term, weight / length);
    }

    return vector;
}

function cosine(a: TermVector, b: TermVector) {
    const [small, large] = a.size <= b.size ? [a, b] : [b, a];
    let dot = 0;

    for (const [term, weight] of small) {
        dot += weight * (large.get(term) ?? 0);
    }

    return dot;
}

/**
 * Links each transcript section to the resource pages most similar to it, by TF-IDF cosine similarity over the
 * sections and pages together, so words that appear everywhere in the course count for little. Each resource is
 * linked at most once per section, at its most similar page.
 */
export function linkSections(
    sections: readonly TranscriptSection[],
    pages: readonly ResourcePage[],
    options: LinkingOptions = {},
): ResourceLink[] {
    const { minScore, relativeScore, maxResourcesPerSection, attachedBoost, minTerms } = { ...DEFAULT_OPTIONS, ...options };

    const sectionCounts = sections.map((section) => termCounts(section.content));
    const pageCounts = pages.map((page) => termCounts(page.content));
    const documents = [...sectionCounts, ...pageCounts];

    const documentFrequency = new Map<string, number>();

    for (const counts of documents) {
        for (const term of counts.keys()) {
            documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
        }
    }

    const idf = new Map<string, number>();

    for (const [term, frequency] of documentFrequency) {
        // smoothed so a term every document shares still counts a little, as it must in small courses
        idf.set(term, Math.log((1 + documents.length) / (1 + frequency)) + 1);
    }

    const pageVectors = pageCounts.map((counts) => (counts.size >= minTerms ? weigh(counts, idf) : undefined));

    return sections.flatMap((section, sectionIndex) => {
        const counts = sectionCounts[sectionIndex]!;

        if (counts.size < minTerms) {
            return [];
        }

        const vector = weigh(counts, idf);
        const bestByResource = new Map<string, ResourceLink>();

        for (const [pageIndex, page] of pages.entries()) {
            const pageVector = pageVectors[pageIndex];

            if (!pageVector) {
                continue;
            }

            const score = cosine(vector, pageVector) * (page.attachedToLecture ? attachedBoost : 1);
            const best = bestByResource.get(page.resourceId);

            if (score >= minScore && (!best || score > best.score)) {
                bestByResource.set(page.resourceId, {
                    startSeconds: section.startSeconds,
                    endSeconds: section.endSeconds,
                    resourceId: page.resourceId,
                    ...(page.pageNumber === undefined ? {} : { pageNumber: page.pageNumber }),
                    score: Math.round(score * 1000) / 1000,
                });
            }
        }

        const ranked = [...bestByResource.values()].toSorted((a, b) => b.score - a.score);
        const cutoff = (ranked[0]?.score ?? 0) * relativeScore;

        return ranked.filter((link) => link.score >= cutoff).slice(0, maxResourcesPerSection);
    });
}
