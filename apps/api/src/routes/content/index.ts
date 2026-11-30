import type { ContentIndexService } from "../../core/content-index/content-index-service.ts";
import { ContentIndexError } from "../../core/content-index/errors.ts";
import type { ContentSourceKind } from "../../core/content-index/model.ts";
import type { CourseRole } from "../../core/course-access/model.ts";
import { ResourceLinkError } from "../../core/resource-links/errors.ts";
import type { ResourceLinkService } from "../../core/resource-links/resource-link-service.ts";
import { Hono, type Env, type MiddlewareHandler } from "hono";

export interface ContentRouteDependencies<E extends Env> {
    requireCourseRole: (role: CourseRole) => MiddlewareHandler<E>;
    getService: () => ContentIndexService;
    getLinkService: () => Pick<ResourceLinkService, "linksFor">;
}

export function createContentRoutes<E extends Env>(dependencies: ContentRouteDependencies<E>) {
    const { requireCourseRole, getService, getLinkService } = dependencies;

    if (typeof requireCourseRole !== "function") {
        throw new TypeError("Course authorization middleware is required");
    }

    const member = requireCourseRole("member");

    if (typeof member !== "function") {
        throw new TypeError("Course authorization middleware is required");
    }

    const routes = new Hono<E>();

    routes.onError((error, c) => {
        if (error instanceof ResourceLinkError) {
            return error.code === "not_found"
                ? c.json({ code: "NOT_FOUND", message: error.message }, 404)
                : c.json({ code: "INVALID_REFERENCE", message: error.message }, 400);
        }

        if (error instanceof ContentIndexError && error.code === "not_found") {
            return c.json({ code: "NOT_FOUND", message: error.message }, 404);
        }

        if (error instanceof ContentIndexError) {
            return c.json({ code: "INVALID_SEARCH", message: error.message }, 400);
        }

        return c.json({ code: "SEARCH_UNAVAILABLE", message: "Content search is unavailable." }, 503);
    });

    /* Retrieve passages from indexed lecture transcripts and course resources */
    routes.get("/:courseId/search", member, async (c) => {
        const limit = c.req.query("limit");

        const items = await getService().search({
            courseId: c.req.param("courseId")!,
            text: c.req.query("q") ?? "",
            lectureId: c.req.query("lectureId"),
            kinds: c.req.queries("kind") as ContentSourceKind[] | undefined,
            limit: limit === undefined ? undefined : Number(limit),
        });

        c.header("Cache-Control", "private, no-store");

        return c.json({ items });
    });

    /* Course resources related to each section of a lecture's transcript */
    routes.get("/:courseId/lectures/:lectureId/resource-links", member, async (c) => {
        const links = await getLinkService().linksFor(c.req.param("courseId")!, c.req.param("lectureId")!);

        c.header("Cache-Control", "private, no-store");

        return c.json(links);
    });

    return routes;
}
