export type ResourceLinkErrorCode = "invalid_reference" | "not_found";

const messages: Record<ResourceLinkErrorCode, string> = {
    invalid_reference: "The course or lecture reference is invalid.",
    not_found: "The course or lecture was not found.",
};

export class ResourceLinkError extends Error {
    readonly code: ResourceLinkErrorCode;

    constructor(code: ResourceLinkErrorCode) {
        super(messages[code]);
        this.name = "ResourceLinkError";
        this.code = code;
    }
}
