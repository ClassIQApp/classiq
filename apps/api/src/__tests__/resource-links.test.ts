import { ResourceLinkError } from "../core/resource-links/errors.ts";
import type { ResourceLinks } from "../core/resource-links/model.ts";
import type { ResourceLinkService } from "../core/resource-links/resource-link-service.ts";
import { createContentRoutes } from "../routes/content/index.ts";
import { Hono, type MiddlewareHandler } from "hono";
import { describe, expect, it, vi } from "vitest";

const linked: ResourceLinks = {
    status: "linked",
    items: [{ startSeconds: 0, endSeconds: 120, resources: [{ resourceId: "4", title: "enzyme-notes.pdf", pageNumber: 2, score: 0.6 }] }],
};

const requireTestRole: MiddlewareHandler = async (c, next) => {
    const granted = c.req.header("test-role");

    if (!granted) {
        return c.json({ code: "UNAUTHENTICATED", message: "Sign in" }, 401);
    }

    if (granted !== "teacher" && granted !== "member") {
        return c.json({ code: "FORBIDDEN", message: "Insufficient role" }, 403);
    }

    await next();
};

function fixture(linksFor: ResourceLinkService["linksFor"] = async () => linked) {
    const service = { linksFor: vi.fn(linksFor) };
    const app = new Hono().route(
        "/courses",
        createContentRoutes({
            getService: () => {
                throw new Error("Search is not used by resource links");
            },
            getLinkService: () => service,
            requireCourseRole: () => requireTestRole,
        }),
    );

    function request(role = "member", path = "/courses/1/lectures/2/resource-links") {
        return app.request(path, { headers: role ? { "test-role": role } : {} });
    }

    return { service, request };
}

describe("resource links router", () => {
    it("returns a lecture's links grouped by transcript section to course members", async () => {
        const { service, request } = fixture();

        const response = await request();

        expect(response.status).toBe(200);
        expect(response.headers.get("Cache-Control")).toBe("private, no-store");
        await expect(response.json()).resolves.toEqual(linked);
        expect(service.linksFor).toHaveBeenCalledWith("1", "2");
    });

    it.each([
        ["", 401],
        ["unrelated", 403],
    ])("denies role %j", async (role, status) => {
        const { service, request } = fixture();

        const response = await request(role);

        expect(response.status).toBe(status);
        expect(service.linksFor).not.toHaveBeenCalled();
    });

    it.each([
        [new ResourceLinkError("not_found"), 404, "NOT_FOUND"],
        [new ResourceLinkError("invalid_reference"), 400, "INVALID_REFERENCE"],
        [new Error("database down"), 503, "SEARCH_UNAVAILABLE"],
    ])("maps %s to %i", async (error, status, code) => {
        const { request } = fixture(async () => {
            throw error;
        });

        const response = await request();

        expect(response.status).toBe(status);
        await expect(response.json()).resolves.toMatchObject({ code });
    });
});
