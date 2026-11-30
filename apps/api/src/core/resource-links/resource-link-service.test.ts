import { ResourceLinkError } from "./errors.ts";
import type { ResourceLink, StoredResourceLink } from "./model.ts";
import type { LinkCandidates, LinkInputs, ResourceLinkRepository, StoredLinks } from "./resource-link-repository.ts";
import { fingerprint, ResourceLinkService } from "./resource-link-service.ts";
import { describe, expect, it, vi } from "vitest";

const candidates: LinkCandidates = {
    sections: [
        {
            startSeconds: 0,
            endSeconds: 120,
            content:
                "Enzymes lower the activation energy of a reaction. The active site binds the substrate, and competitive inhibitors block the active site while noncompetitive inhibitors bind elsewhere.",
        },
    ],
    pages: [
        {
            resourceId: "4",
            pageNumber: 2,
            attachedToLecture: true,
            content:
                "Enzyme kinetics. Enzymes lower activation energy. Substrate binds the active site. Competitive inhibitors compete for the active site; noncompetitive inhibitors bind an allosteric site.",
        },
    ],
};

/** An in-memory repository that stores what `replace` writes, so the service's reuse decisions are observable. */
function fakeRepository(inputs: LinkInputs | ResourceLinkError) {
    let stored: StoredLinks | undefined;

    const repository = {
        inputs: vi.fn(async () => {
            if (inputs instanceof ResourceLinkError) {
                throw inputs;
            }

            return inputs;
        }),
        candidates: vi.fn(async () => candidates),
        stored: vi.fn(async () => stored),
        replace: vi.fn(async (_courseId: string, _lectureId: string, inputsHash: string, links: readonly ResourceLink[]) => {
            stored = { inputsHash, links: links.map((link): StoredResourceLink => ({ ...link, title: "enzyme-notes.pdf" })) };
        }),
    } satisfies ResourceLinkRepository;

    return {
        repository,
        setInputs(next: LinkInputs) {
            inputs = next;
        },
    };
}

describe("ResourceLinkService", () => {
    it("computes links on first request and groups them by transcript section", async () => {
        const { repository } = fakeRepository({ transcriptHash: "t1", resources: ["4:r1"] });

        const links = await new ResourceLinkService(repository).linksFor("1", "2");

        expect(links).toEqual({
            status: "linked",
            items: [
                {
                    startSeconds: 0,
                    endSeconds: 120,
                    resources: [{ resourceId: "4", title: "enzyme-notes.pdf", pageNumber: 2, score: expect.any(Number) }],
                },
            ],
        });
        expect(repository.replace).toHaveBeenCalledWith(
            "1",
            "2",
            fingerprint({ transcriptHash: "t1", resources: ["4:r1"] }),
            expect.any(Array),
        );
    });

    it("reuses stored links while the transcript and resources are unchanged", async () => {
        const { repository } = fakeRepository({ transcriptHash: "t1", resources: ["4:r1"] });
        const service = new ResourceLinkService(repository);

        const first = await service.linksFor("1", "2");
        const second = await service.linksFor("1", "2");

        expect(second).toEqual(first);
        expect(repository.candidates).toHaveBeenCalledTimes(1);
        expect(repository.replace).toHaveBeenCalledTimes(1);
    });

    it.each([
        ["the transcript is reprocessed", { transcriptHash: "t2", resources: ["4:r1"] }],
        ["a resource is added", { transcriptHash: "t1", resources: ["4:r1", "5:r5"] }],
        ["a resource is removed or fails to index", { transcriptHash: "t1", resources: [] }],
        ["a resource is re-indexed", { transcriptHash: "t1", resources: ["4:r2"] }],
    ])("recomputes stale links when %s", async (_change, next) => {
        const { repository, setInputs } = fakeRepository({ transcriptHash: "t1", resources: ["4:r1"] });
        const service = new ResourceLinkService(repository);

        await service.linksFor("1", "2");
        setInputs(next);
        await service.linksFor("1", "2");

        expect(repository.replace).toHaveBeenCalledTimes(2);
        expect(repository.replace).toHaveBeenLastCalledWith("1", "2", fingerprint(next), expect.any(Array));
    });

    it("reports a lecture without an indexed transcript and computes nothing", async () => {
        const { repository } = fakeRepository({ resources: ["4:r1"] });

        await expect(new ResourceLinkService(repository).linksFor("1", "2")).resolves.toEqual({ status: "no_transcript", items: [] });
        expect(repository.candidates).not.toHaveBeenCalled();
    });

    it("rejects malformed ids and passes through unknown lectures", async () => {
        const { repository } = fakeRepository(new ResourceLinkError("not_found"));
        const service = new ResourceLinkService(repository);

        await expect(service.linksFor("1", "abc")).rejects.toMatchObject({ code: "invalid_reference" });
        await expect(service.linksFor("1", "2")).rejects.toMatchObject({ code: "not_found" });
        expect(repository.inputs).toHaveBeenCalledTimes(1);
    });
});
