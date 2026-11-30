import type { ResourcePage, TranscriptSection } from "./model.ts";
import { linkSections, tokenize } from "./relatedness.ts";
import { describe, expect, it } from "vitest";

const scheduling: TranscriptSection = {
    startSeconds: 0,
    endSeconds: 150,
    content:
        "Okay so today we're talking about CPU scheduling. The scheduler decides which process runs next. With shortest job first, the scheduler picks the process with the shortest CPU burst, which minimizes average waiting time. Round robin instead gives every process a fixed time quantum and preempts it when the quantum expires, so response time stays low for interactive processes.",
};

const deadlock: TranscriptSection = {
    startSeconds: 150,
    endSeconds: 300,
    content:
        "Now deadlock. A deadlock happens when processes hold resources and wait for each other in a cycle. You need four conditions: mutual exclusion, hold and wait, no preemption and circular wait. The banker's algorithm avoids deadlock by checking whether granting a request leaves the system in a safe state.",
};

const smallTalk: TranscriptSection = {
    startSeconds: 300,
    endSeconds: 360,
    content: "Alright, any questions before the break? Grab a coffee and we'll be back in ten minutes, see you soon everyone.",
};

const notes = (pageNumber: number, content: string, attachedToLecture = false): ResourcePage => ({
    resourceId: "1",
    pageNumber,
    attachedToLecture,
    content,
});

const schedulingPage = notes(
    3,
    "CPU scheduling algorithms. Shortest job first (SJF) selects the process with the shortest next CPU burst and gives the minimum average waiting time. Round robin scheduling assigns each process a time quantum; when the quantum expires the process is preempted and placed at the back of the ready queue.",
);

const deadlockPage = notes(
    7,
    "Deadlock characterization. Four necessary conditions: mutual exclusion, hold and wait, no preemption, circular wait. Deadlock avoidance with the banker's algorithm only grants a resource request if the system remains in a safe state.",
);

const memoryPage: ResourcePage = {
    resourceId: "2",
    pageNumber: 1,
    attachedToLecture: false,
    content:
        "Virtual memory and paging. A page table maps virtual pages to physical frames. A page fault occurs when a referenced page is not resident in memory, and the replacement policy (FIFO, LRU, optimal) chooses a victim frame.",
};

describe("linkSections", () => {
    it("links each transcript section to the page that covers the same topic", () => {
        const links = linkSections([scheduling, deadlock], [schedulingPage, deadlockPage, memoryPage]);

        expect(links).toEqual([
            expect.objectContaining({ startSeconds: 0, endSeconds: 150, resourceId: "1", pageNumber: 3 }),
            expect.objectContaining({ startSeconds: 150, endSeconds: 300, resourceId: "1", pageNumber: 7 }),
        ]);
    });

    it("leaves sections without related material unlinked", () => {
        expect(linkSections([smallTalk], [schedulingPage, deadlockPage, memoryPage])).toEqual([]);
        expect(linkSections([scheduling], [memoryPage])).toEqual([]);
    });

    it("drops pages that only share a word or two with a section that has a strong match", () => {
        const pcbPage: ResourcePage = {
            resourceId: "3",
            pageNumber: 2,
            attachedToLecture: false,
            content:
                "Processes. A process control block stores the process state, program counter, CPU registers and scheduling information. Context switches save and restore the PCB.",
        };

        expect(linkSections([scheduling], [schedulingPage, pcbPage]).map((link) => link.resourceId)).toEqual(["1"]);
    });

    it("handles a lecture or course with nothing to link", () => {
        expect(linkSections([], [schedulingPage])).toEqual([]);
        expect(linkSections([scheduling], [])).toEqual([]);
    });

    it("links each resource once per section, at its most related page", () => {
        const links = linkSections(
            [scheduling],
            [deadlockPage, schedulingPage, { ...schedulingPage, pageNumber: 4, content: "Scheduling continued: priority scheduling." }],
        );

        expect(links.map((link) => [link.resourceId, link.pageNumber])).toEqual([["1", 3]]);
    });

    it("keeps at most the configured number of resources, best first", () => {
        const copies = ["5", "6", "7", "8"].map((resourceId, index) => ({
            ...schedulingPage,
            resourceId,
            content: `${schedulingPage.content} ${"extra ".repeat(index)}`,
        }));

        const links = linkSections([scheduling], copies, { maxResourcesPerSection: 2 });

        expect(links).toHaveLength(2);
        expect(links[0]!.score).toBeGreaterThanOrEqual(links[1]!.score);
    });

    it("prefers resources attached to the lecture when they are as related", () => {
        const courseCopy: ResourcePage = { ...schedulingPage, resourceId: "9" };
        const lectureCopy: ResourcePage = { ...schedulingPage, resourceId: "10", attachedToLecture: true };

        const links = linkSections([scheduling], [courseCopy, lectureCopy]);

        expect(links.map((link) => link.resourceId)).toEqual(["10", "9"]);
    });
});

describe("tokenize", () => {
    it("drops stop words, spoken filler, numbers and short words, and folds plurals", () => {
        expect(tokenize("Okay so the processes and queries are basically like 42 deadlocks in an OS")).toEqual([
            "process",
            "query",
            "deadlock",
        ]);
    });
});
