-- Level Up Prep · members area · D1 (SQLite) schema.
-- Its own database, separate from Level Up Hoops Academy. Same conventions:
-- times are UTC ISO strings, calendar dates are Pacific (Indio) dates YYYY-MM-DD, money is integer US cents.

-- ---------- accounts ----------
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('parent','staff','admin')),
  finance_access INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX idx_auth_sessions_user ON auth_sessions(user_id);

CREATE TABLE invites (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('staff','admin')),
  staff_id TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE reset_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE login_attempts (
  key TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX idx_login_attempts_key ON login_attempts(key, at);

-- Teachers, coaches, study hall monitors. They see the enrolled students' names, attendance and academic checks. Never money.
CREATE TABLE staff (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  title TEXT,
  user_id TEXT REFERENCES users(id),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

-- ---------- families ----------
CREATE TABLE families (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  parent_name TEXT NOT NULL,
  phone TEXT,
  address TEXT,
  emergency_contact TEXT,
  waiver_signed INTEGER NOT NULL DEFAULT 0,
  waiver_signed_on TEXT,
  waiver_signed_name TEXT,
  created_at TEXT NOT NULL
);

-- Student athletes are minors: everything belongs to the parent account.
CREATE TABLE students (
  id TEXT PRIMARY KEY,
  family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  birth_date TEXT,
  current_grade INTEGER CHECK (current_grade BETWEEN 4 AND 12),
  gender TEXT NOT NULL DEFAULT 'unspecified' CHECK (gender IN ('girl','boy','unspecified')),
  current_school TEXT,
  position TEXT,
  height TEXT,
  film_link TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_students_family ON students(family_id);

-- ---------- admissions ----------
CREATE TABLE school_years (
  id TEXT PRIMARY KEY,               -- e.g. 2027-28
  name TEXT NOT NULL,
  starts_on TEXT NOT NULL,
  ends_on TEXT NOT NULL,
  applications_open INTEGER NOT NULL DEFAULT 0,
  min_grade INTEGER NOT NULL DEFAULT 5,
  max_grade INTEGER NOT NULL DEFAULT 12,
  tuition_cents INTEGER,             -- NULL until the owner sets it
  deposit_cents INTEGER,
  created_at TEXT NOT NULL
);

-- One application per student per school year (a withdrawn or declined one can be replaced).
CREATE TABLE applications (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id),
  family_id TEXT NOT NULL REFERENCES families(id),
  school_year_id TEXT NOT NULL REFERENCES school_years(id),
  entry_grade INTEGER NOT NULL CHECK (entry_grade BETWEEN 5 AND 12),
  program TEXT NOT NULL CHECK (program IN ('boys_basketball','girls_basketball')),
  education_provider TEXT NOT NULL DEFAULT 'undecided' CHECK (education_provider IN ('mission_vista','best','pacific_coast','epic','other','undecided')),
  funding TEXT NOT NULL DEFAULT 'undecided' CHECK (funding IN ('provider_funding','private_pay','assistance','undecided')),
  academic_goals TEXT,
  athletic_goals TEXT,
  notes TEXT,
  status TEXT NOT NULL CHECK (status IN ('draft','submitted','assessment','accepted','waitlisted','declined','withdrawn','enrolled')),
  assessment_at TEXT,
  decision_note TEXT,               -- shown to the family
  internal_note TEXT,               -- admins only
  submitted_at TEXT,
  decided_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_applications_family ON applications(family_id);
CREATE INDEX idx_applications_year_status ON applications(school_year_id, status);
CREATE UNIQUE INDEX uq_applications_live ON applications(student_id, school_year_id) WHERE status NOT IN ('withdrawn','declined');

-- Accepted and confirmed: the student is in the program for that school year.
CREATE TABLE enrollments (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL UNIQUE REFERENCES applications(id),
  student_id TEXT NOT NULL REFERENCES students(id),
  family_id TEXT NOT NULL REFERENCES families(id),
  school_year_id TEXT NOT NULL REFERENCES school_years(id),
  grade INTEGER NOT NULL,
  program TEXT NOT NULL,
  team TEXT,
  tuition_cents INTEGER NOT NULL DEFAULT 0,   -- copied at enrollment, later price edits never change it
  status TEXT NOT NULL CHECK (status IN ('active','withdrawn')),
  withdrawn_on TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_enrollments_family ON enrollments(family_id);
CREATE INDEX idx_enrollments_year ON enrollments(school_year_id, status);
CREATE UNIQUE INDEX uq_enrollments_student_year ON enrollments(student_id, school_year_id) WHERE status = 'active';

-- Tuition, deposits and fees received. Recorded by the owner; no card data in this system.
CREATE TABLE payments (
  id TEXT PRIMARY KEY,
  enrollment_id TEXT NOT NULL REFERENCES enrollments(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents <> 0),   -- negative = refund
  kind TEXT NOT NULL CHECK (kind IN ('deposit','tuition','fee','refund')),
  method TEXT NOT NULL CHECK (method IN ('cash','check','card','bank_transfer','provider_funding','assistance')),
  paid_on TEXT NOT NULL,
  reference TEXT,
  note TEXT,
  recorded_by TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_payments_enrollment ON payments(enrollment_id);
CREATE INDEX idx_payments_paid_on ON payments(paid_on);

-- ---------- daily program ----------
-- Three blocks a day: academics (8 AM to 1 PM with the education provider), study hall, and basketball training.
CREATE TABLE attendance (
  id TEXT PRIMARY KEY,
  enrollment_id TEXT NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  block TEXT NOT NULL CHECK (block IN ('academics','study_hall','training')),
  status TEXT NOT NULL CHECK (status IN ('present','late','absent','excused')),
  marked_by TEXT,
  marked_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_attendance ON attendance(enrollment_id, day, block);
CREATE INDEX idx_attendance_day ON attendance(day, block);

-- Weekly academic accountability: grade monitoring that decides basketball eligibility.
CREATE TABLE academic_checks (
  id TEXT PRIMARY KEY,
  enrollment_id TEXT NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  week_of TEXT NOT NULL,              -- Monday of the week
  status TEXT NOT NULL CHECK (status IN ('on_track','watch','ineligible')),
  note TEXT,
  author TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_academic_checks ON academic_checks(enrollment_id, week_of);

CREATE TABLE announcements (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  audience TEXT NOT NULL DEFAULT 'families' CHECK (audience IN ('families','enrolled','staff','everyone')),
  published_at TEXT NOT NULL,
  author TEXT
);
CREATE INDEX idx_announcements_published ON announcements(published_at);

CREATE TABLE calendar_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('closed','event','deadline')),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  name TEXT NOT NULL
);

-- ---------- interest list ----------
-- Every website form posts here (home page, admissions page, and the Prep page on the Hoops site).
-- The CRM of record is Carlos Dominguez's CRM; this table is the source until that sync exists.
CREATE TABLE inquiries (
  id TEXT PRIMARY KEY,
  receipt TEXT UNIQUE,                -- the form's Idempotency-Key, so a double click saves one row
  parent_name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  student_name TEXT,
  student_age INTEGER,
  current_grade TEXT,
  entry_grade TEXT,
  program TEXT,
  education_provider TEXT,
  details TEXT,                       -- JSON with the other form fields (school, height, position, team, film, sports)
  notes TEXT,
  source TEXT NOT NULL DEFAULT 'website',
  stage TEXT NOT NULL DEFAULT 'new' CHECK (stage IN ('new','contacted','assessment','applied','lost')),
  family_id TEXT REFERENCES families(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_inquiries_stage ON inquiries(stage, created_at);
CREATE INDEX idx_inquiries_email ON inquiries(email);

-- Append-only audit log of decisions and money.
CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  actor_email TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_audit_entity ON audit_log(entity, entity_id);
