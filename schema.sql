CREATE TABLE IF NOT EXISTS work (
id INTEGER PRIMARY KEY AUTOINCREMENT,
title TEXT NOT NULL,
owner TEXT NOT NULL,
done INTEGER DEFAULT 0 CHECK(done IN(0,1)),
evidence TEXT DEFAULT '',
UNIQUE(title,owner),
CHECK(done=0 OR length(trim(evidence))>0)
);