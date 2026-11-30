import { useAuth } from "../../api/auth/provider";
import { displayError } from "../../api/lectures/processing";
import type { LinkedResource, LinkedSection } from "../../api/lectures/resource-links";
import { useResourceLinks } from "../../api/lectures/use-lecture";
import { createResourcesApi } from "../../api/resources/client";
import { useTranslation } from "../../i18n/use-translation";
import type { InterfaceLanguage } from "../../pages/settings/language-preferences";
import { openInNewTab } from "../courses/open-in-new-tab";
import { TimestampButton } from "./timestamp";
import { FilePdfIcon } from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";

const SECTIONS_PREVIEW = 6;

interface RelatedMaterialMessages {
    heading: string;
    description: string;
    empty: string;
    loading: string;
    loadError: string;
    tryAgain: string;
    showAll: (count: number) => string;
    showFewer: string;
    page: (page: number) => string;
    opening: string;
    popupBlocked: string;
    openFailed: string;
    openLabel: (title: string, page?: number) => string;
}

const messagesByLanguage: Record<InterfaceLanguage, RelatedMaterialMessages> = {
    en: {
        heading: "Related materials",
        description: "Course PDFs that cover the same topics as parts of this lecture.",
        empty: "No course materials match this lecture yet.",
        loading: "Loading…",
        loadError: "Couldn’t load related materials.",
        tryAgain: "Try again",
        showAll: (count) => `Show all ${count} moments`,
        showFewer: "Show fewer",
        page: (page) => `p. ${page}`,
        opening: "Opening…",
        popupBlocked: "Allow popups and try opening the PDF again.",
        openFailed: "Couldn’t open this PDF. Try again for a fresh link.",
        openLabel: (title, page) => (page === undefined ? `Open ${title}` : `Open ${title} at page ${page}`),
    },

    es: {
        heading: "Materiales relacionados",
        description: "PDF del curso que tratan los mismos temas que partes de esta clase.",
        empty: "Todavía no hay materiales del curso relacionados con esta clase.",
        loading: "Cargando…",
        loadError: "No se pudieron cargar los materiales relacionados.",
        tryAgain: "Intentar de nuevo",
        showAll: (count) => `Mostrar los ${count} momentos`,
        showFewer: "Mostrar menos",
        page: (page) => `pág. ${page}`,
        opening: "Abriendo…",
        popupBlocked: "Permite las ventanas emergentes e intenta abrir el PDF de nuevo.",
        openFailed: "No se pudo abrir este PDF. Inténtalo de nuevo.",
        openLabel: (title, page) => (page === undefined ? `Abrir ${title}` : `Abrir ${title} en la página ${page}`),
    },

    ar: {
        heading: "مواد ذات صلة",
        description: "ملفات PDF من المقرر تتناول الموضوعات نفسها التي تتناولها أجزاء من هذه المحاضرة.",
        empty: "لا توجد بعد مواد من المقرر مرتبطة بهذه المحاضرة.",
        loading: "جارٍ التحميل…",
        loadError: "تعذر تحميل المواد ذات الصلة.",
        tryAgain: "حاول مرة أخرى",
        showAll: (count) => `عرض جميع المقاطع (${count})`,
        showFewer: "عرض أقل",
        page: (page) => `ص. ${page}`,
        opening: "جارٍ الفتح…",
        popupBlocked: "اسمح بالنوافذ المنبثقة ثم حاول فتح ملف PDF مرة أخرى.",
        openFailed: "تعذر فتح ملف PDF هذا. حاول مرة أخرى.",
        openLabel: (title, page) => (page === undefined ? `فتح ${title}` : `فتح ${title} عند الصفحة ${page}`),
    },

    de: {
        heading: "Passende Materialien",
        description: "Kurs-PDFs, die dieselben Themen wie Teile dieser Vorlesung behandeln.",
        empty: "Noch passen keine Kursmaterialien zu dieser Vorlesung.",
        loading: "Wird geladen…",
        loadError: "Passende Materialien konnten nicht geladen werden.",
        tryAgain: "Erneut versuchen",
        showAll: (count) => `Alle ${count} Stellen anzeigen`,
        showFewer: "Weniger anzeigen",
        page: (page) => `S. ${page}`,
        opening: "Wird geöffnet…",
        popupBlocked: "Erlaube Pop-ups und versuche erneut, das PDF zu öffnen.",
        openFailed: "Dieses PDF konnte nicht geöffnet werden. Versuche es erneut.",
        openLabel: (title, page) => (page === undefined ? `${title} öffnen` : `${title} auf Seite ${page} öffnen`),
    },

    fr: {
        heading: "Documents associés",
        description: "Les PDF du cours qui traitent des mêmes sujets que certains passages de ce cours.",
        empty: "Aucun document du cours ne correspond encore à ce cours.",
        loading: "Chargement…",
        loadError: "Impossible de charger les documents associés.",
        tryAgain: "Réessayer",
        showAll: (count) => `Afficher les ${count} passages`,
        showFewer: "Afficher moins",
        page: (page) => `p. ${page}`,
        opening: "Ouverture…",
        popupBlocked: "Autorisez les fenêtres contextuelles puis essayez d’ouvrir le PDF à nouveau.",
        openFailed: "Impossible d’ouvrir ce PDF. Veuillez réessayer.",
        openLabel: (title, page) => (page === undefined ? `Ouvrir ${title}` : `Ouvrir ${title} à la page ${page}`),
    },
};

export type RelatedMaterialsState =
    { status: "loading" } | { status: "error"; message: string; retrying: boolean } | { status: "ready"; sections: LinkedSection[] };

interface RelatedMaterialsListProps {
    state: RelatedMaterialsState;
    /** The resource whose download link is being fetched, if any. */
    opening: string | null;
    openError: string;
    onSeek: (seconds: number) => void;
    onOpen: (resource: LinkedResource) => void;
    onRetry: () => void;
}

export function RelatedMaterialsList({ state, opening, openError, onSeek, onOpen, onRetry }: RelatedMaterialsListProps) {
    const { language } = useTranslation();
    const messages = messagesByLanguage[language];
    const [showAll, setShowAll] = useState(false);

    function showContent() {
        if (state.status === "loading") {
            return <p className="lecture-muted">{messages.loading}</p>;
        }

        if (state.status === "error") {
            return (
                <div className="lecture-panel-message">
                    <p>
                        {messages.loadError} {state.message}
                    </p>

                    <button type="button" className="lecture-text-button" disabled={state.retrying} onClick={onRetry}>
                        {state.retrying ? messages.loading : messages.tryAgain}
                    </button>
                </div>
            );
        }

        if (state.sections.length === 0) {
            return <p className="lecture-panel-message">{messages.empty}</p>;
        }

        const visible = showAll ? state.sections : state.sections.slice(0, SECTIONS_PREVIEW);

        return (
            <>
                <ul className="lecture-related-list" role="list">
                    {visible.map((section) => (
                        <li key={`${section.startSeconds}:${section.endSeconds}`} className="lecture-related">
                            <TimestampButton seconds={section.startSeconds} onSeek={onSeek} />

                            <span className="lecture-related-resources">
                                {section.resources.map((resource) => (
                                    <button
                                        key={resource.resourceId}
                                        type="button"
                                        className="lecture-related-resource"
                                        aria-label={messages.openLabel(resource.title, resource.pageNumber)}
                                        disabled={opening !== null}
                                        onClick={() => onOpen(resource)}
                                    >
                                        <FilePdfIcon size={16} aria-hidden />

                                        <span>
                                            {opening === resource.resourceId
                                                ? messages.opening
                                                : resource.pageNumber === undefined
                                                  ? resource.title
                                                  : `${resource.title} · ${messages.page(resource.pageNumber)}`}
                                        </span>
                                    </button>
                                ))}
                            </span>
                        </li>
                    ))}
                </ul>

                {state.sections.length > SECTIONS_PREVIEW && (
                    <button type="button" className="lecture-text-button" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
                        {showAll ? messages.showFewer : messages.showAll(state.sections.length)}
                    </button>
                )}

                {openError && <p role="alert">{openError}</p>}
            </>
        );
    }

    return (
        <section className="lecture-card lecture-related-card" aria-labelledby="lecture-related-heading">
            <h2 id="lecture-related-heading">
                {messages.heading}

                {state.status === "ready" && state.sections.length > 0 && <span className="lecture-count">{state.sections.length}</span>}
            </h2>

            <p className="lecture-related-description">{messages.description}</p>

            {showContent()}
        </section>
    );
}

interface RelatedMaterialsProps {
    courseId: string;
    lectureId: string;
    /** The current transcript's hash; links are only requested once the lecture has a transcript. */
    transcriptHash: string | undefined;
    onSeek: (seconds: number) => void;
}

/** Course PDF pages related to each part of the lecture, linked from the transcript's time ranges. */
export default function RelatedMaterials({ courseId, lectureId, transcriptHash, onSeek }: RelatedMaterialsProps) {
    const { language } = useTranslation();
    const messages = messagesByLanguage[language];
    const { apiFetch } = useAuth();
    const resources = useMemo(() => createResourcesApi(apiFetch), [apiFetch]);
    const links = useResourceLinks(courseId, lectureId, transcriptHash);
    const lifetime = useRef<AbortController | null>(null);
    const [opening, setOpening] = useState<string | null>(null);
    const [openError, setOpenError] = useState("");

    useEffect(() => {
        const controller = new AbortController();
        lifetime.current = controller;

        return () => controller.abort();
    }, []);

    async function open(resource: LinkedResource) {
        const signal = lifetime.current?.signal;

        if (!signal || signal.aborted) {
            return;
        }

        setOpening(resource.resourceId);
        setOpenError("");

        try {
            const outcome = await openInNewTab(async () => {
                const url = await resources.download(courseId, resource.resourceId, signal);

                return resource.pageNumber === undefined ? url : `${url}#page=${resource.pageNumber}`;
            }, signal);

            if (outcome === "blocked") {
                setOpenError(messages.popupBlocked);
            }
        } catch (error) {
            if (!signal.aborted) {
                setOpenError(language === "en" && error instanceof Error ? displayError(error) : messages.openFailed);
            }
        } finally {
            if (!signal.aborted) {
                setOpening(null);
            }
        }
    }

    if (transcriptHash === undefined || links.data?.status === "no_transcript") {
        return null;
    }

    let state: RelatedMaterialsState = { status: "loading" };

    if (links.data) {
        state = { status: "ready", sections: links.data.items };
    } else if (links.isError) {
        state = { status: "error", message: displayError(links.error), retrying: links.isFetching };
    }

    return (
        <RelatedMaterialsList
            state={state}
            opening={opening}
            openError={openError}
            onSeek={onSeek}
            onOpen={(resource) => void open(resource)}
            onRetry={() => void links.refetch()}
        />
    );
}
