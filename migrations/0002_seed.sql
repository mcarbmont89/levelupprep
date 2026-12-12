-- Starting data. Dates and tuition are placeholders until the owner confirms them in the admin pages.
-- The admissions page says: applications open Nov 1 2026, decisions Jan 2027, first day Aug 2027.
-- The home page says "Enrolling for 2028", so 2028-29 exists too, closed for now.
INSERT INTO school_years(id,name,starts_on,ends_on,applications_open,min_grade,max_grade,tuition_cents,deposit_cents,created_at) VALUES
  ('2027-28','2027–28 school year','2027-08-09','2028-05-26',1,5,12,NULL,NULL,'2026-12-12T00:00:00.000Z'),
  ('2028-29','2028–29 school year','2028-08-07','2029-05-25',0,6,12,NULL,NULL,'2026-12-12T00:00:00.000Z');

INSERT INTO calendar_events(id,type,start_date,end_date,name) VALUES
  ('cal_decisions_2027','deadline','2027-01-15','2027-01-15','Admission decisions sent to families'),
  ('cal_first_day_2027','event','2027-08-09','2027-08-09','First day of the 2027–28 school year');
