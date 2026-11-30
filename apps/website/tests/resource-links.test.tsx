import { createApiFetch } from "../src/api/auth/client.ts";
import { fetchResourceLinks } from "../src/api/lectures/resource-links.ts";
import type { LinkedSection } from "../src/api/lectures/resource-links.ts";
import { resourceLinksQueryKey } from "../src/api/lectures/use-lecture.ts";
import { RelatedMaterialsList } from "../src/components/lectures/related-materials.tsx";
import type { RelatedMaterialsState } from "../src/components/lectures/related-materials.tsx";
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

const sections: LinkedSection[] = [
    {
        startSeconds: 754,
        endSeconds: 890,
        resources: [
            { resourceId: "4", title: "Week 3 notes.pdf", pageNumber: 4, score: 0.62 },
            { resourceId: "9", title: "Chapter 5 slides.pdf", pageNumber: 12, score: 0.41 },
        ],
    },
    { startSeconds: 1200, endSeconds: 1330, resources: [{ resourceId: "4", title: "Week 3 notes.pdf", pageNumber: 7, score: 0.55 }] },
];

function ignore() {}

function render(state: RelatedMaterialsState, opening: string | null = null, openError = "") {
    return renderToStaticMarkup(
        <RelatedMaterialsList state={state} opening={opening} openError={openError} onSeek={ignore} onOpen={ignore} onRetry={ignore} />,
    );
}

test("resource links are requested for the lecture with credentials", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const request = createApiFetch("https://api.example.com", async (url, init) => {
        calls.push({ url: String(url), init });

        return Response.json({ status: "linked", items: sections });
    });

    assert.deepEqual(await fetchResourceLinks(request, "1", "2"), { status: "linked", items: sections });
    assert.equal(calls[0]?.url, "https://api.example.com/courses/1/lectures/2/resource-links");
    assert.equal(calls[0]?.init?.credentials, "include");
});

test("links are cached per account and transcript version", () => {
    assert.notDeepEqual(resourceLinksQueryKey("1", "10", "2", "hash-a"), resourceLinksQueryKey("2", "10", "2", "hash-a"));
    assert.notDeepEqual(resourceLinksQueryKey("1", "10", "2", "hash-a"), resourceLinksQueryKey("1", "10", "2", "hash-b"));
});

test("each linked moment shows a timestamp and the related PDF pages", () => {
    const markup = render({ status: "ready", sections });

    assert.match(markup, /Related materials/);
    assert.match(markup, /lecture-count">2</);
    assert.match(markup, /Play recording from 12:34/);
    assert.match(markup, /Play recording from 20:00/);
    assert.match(markup, /Week 3 notes\.pdf · p\. 4/);
    assert.match(markup, /Chapter 5 slides\.pdf · p\. 12/);
    assert.match(markup, /aria-label="Open Week 3 notes\.pdf at page 7"/);
});

test("a lecture with no related material says so", () => {
    const markup = render({ status: "ready", sections: [] });

    assert.match(markup, /No course materials match this lecture yet/);
    assert.doesNotMatch(markup, /lecture-count/);
});

test("loading and load failures offer a retry", () => {
    assert.match(render({ status: "loading" }), /Loading…/);

    const failed = render({ status: "error", message: "Couldn't reach ClassIQ.", retrying: false });

    assert.match(failed, /Couldn’t load related materials\. Couldn&#x27;t reach ClassIQ\./);
    assert.match(failed, /Try again/);
});

test("while a PDF opens, links are disabled and its row says so", () => {
    const markup = render({ status: "ready", sections }, "9", "Allow popups and try opening the PDF again.");

    assert.equal(markup.match(/disabled=""/g)?.length, 3);
    assert.match(markup, /Opening…/);
    assert.match(markup, /role="alert">Allow popups/);
});

test("long lectures show the first moments and offer the rest", () => {
    const many = Array.from({ length: 8 }, (_, index) => ({ ...sections[0]!, startSeconds: index * 100, endSeconds: index * 100 + 90 }));
    const markup = render({ status: "ready", sections: many });

    assert.equal(markup.match(/class="lecture-related"/g)?.length, 6);
    assert.match(markup, /Show all 8 moments/);
});
