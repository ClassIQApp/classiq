-- one row per lecture whose links have been computed; inputs_hash fingerprints the transcript and the course's
-- indexed resources, so links are recomputed when either changes
CREATE TABLE transcript_resource_link_sets (
    lecture_id INTEGER PRIMARY KEY,
    course_id INTEGER NOT NULL,
    inputs_hash TEXT NOT NULL,
    computed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (course_id, lecture_id),
    FOREIGN KEY (course_id, lecture_id) REFERENCES lectures(fk_course_id, id) ON DELETE CASCADE
);

-- a transcript time range linked to a resource page; deleting the lecture or resource deletes the link
CREATE TABLE transcript_resource_links (
    id SERIAL PRIMARY KEY,
    course_id INTEGER NOT NULL,
    lecture_id INTEGER NOT NULL,
    start_seconds DOUBLE PRECISION NOT NULL CHECK (start_seconds >= 0),
    end_seconds DOUBLE PRECISION NOT NULL CHECK (end_seconds >= start_seconds),
    resource_id INTEGER NOT NULL,
    page_number INTEGER CHECK (page_number >= 1),
    score REAL NOT NULL CHECK (score > 0),
    rank INTEGER NOT NULL CHECK (rank >= 0),
    FOREIGN KEY (course_id, lecture_id) REFERENCES transcript_resource_link_sets(course_id, lecture_id) ON DELETE CASCADE,
    FOREIGN KEY (course_id, resource_id) REFERENCES course_resources(fk_course_id, id) ON DELETE CASCADE
);
CREATE INDEX transcript_resource_links_by_lecture ON transcript_resource_links(lecture_id, start_seconds, rank);
CREATE INDEX transcript_resource_links_by_resource ON transcript_resource_links(resource_id);
