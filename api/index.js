// Level Up Prep members-area API. Mounted by worker.js under /api/v1/*.
// Same structure as the Level Up Hoops Academy API: plain modules, no framework, createApi({ now }) for tests.
import { ApiError, errorResponse, fail, requireSameOrigin } from './http.js';
import * as auth from './auth.js';
import * as pub from './routes-public.js';
import * as parent from './routes-parent.js';
import * as staff from './routes-staff.js';
import * as admin from './routes-admin.js';
import * as finance from './routes-finance.js';
import * as hub from './routes-hub.js';

const PREFIX = '/api/v1';

// [method, path pattern, handler, needsAuth]. :params become c.params.
const routes = [
  ['GET', '/school-years', pub.listSchoolYears, false],
  ['GET', '/calendar', pub.listCalendar, false],
  ['GET', '/hub/snapshot', hub.snapshot, false], // the owner's CRM, with a shared token (routes-hub.js)

  ['POST', '/auth/register', (c) => auth.register(c.request, c.db, c.env, c.now), false],
  ['POST', '/auth/login', (c) => auth.login(c.request, c.db, c.now), false],
  ['POST', '/auth/logout', (c) => auth.logout(c.request, c.db), false],
  ['POST', '/auth/forgot', (c) => auth.forgotPassword(c.request, c.db, c.env, c.now, c.url.origin), false],
  ['POST', '/auth/reset', (c) => auth.resetPassword(c.request, c.db, c.now), false],

  // family
  ['GET', '/me', parent.me, true],
  ['GET', '/school-year', parent.openYear, true],
  ['GET', '/announcements', parent.listAnnouncements, true],
  ['PUT', '/family', parent.updateFamily, true],
  ['POST', '/family/waiver', parent.signWaiver, true],
  ['GET', '/students', parent.listStudents, true],
  ['POST', '/students', parent.createStudent, true],
  ['PATCH', '/students/:id', parent.updateStudent, true],
  ['DELETE', '/students/:id', parent.removeStudent, true],
  ['GET', '/applications', parent.listApplications, true],
  ['POST', '/applications', parent.createApplication, true],
  ['PATCH', '/applications/:id', parent.updateApplication, true],
  ['POST', '/applications/:id/submit', parent.submitApplication, true],
  ['POST', '/applications/:id/withdraw', parent.withdrawApplication, true],
  ['POST', '/applications/:id/confirm', parent.confirmEnrollment, true],
  ['GET', '/enrollments', parent.listEnrollments, true],
  ['GET', '/enrollments/:id/attendance', parent.enrollmentAttendance, true],

  // staff (and admin)
  ['GET', '/staff/roster', staff.roster, true],
  ['GET', '/staff/attendance', staff.getAttendance, true],
  ['PUT', '/staff/attendance', staff.putAttendance, true],
  ['GET', '/staff/attendance/report', staff.attendanceReport, true],
  ['GET', '/staff/academic-checks', staff.getAcademicChecks, true],
  ['PUT', '/staff/academic-checks', staff.putAcademicChecks, true],

  // admissions office
  ['GET', '/admin/applications', admin.listApplications, true],
  ['GET', '/admin/applications/:id', admin.applicationDetail, true],
  ['PATCH', '/admin/applications/:id', admin.decideApplication, true],
  ['GET', '/admin/enrollments', admin.listEnrollments, true],
  ['PATCH', '/admin/enrollments/:id', admin.updateEnrollment, true],
  ['GET', '/admin/families', admin.listFamilies, true],
  ['GET', '/admin/families/:id', admin.familyDetail, true],
  ['GET', '/admin/staff', admin.listStaff, true],
  ['POST', '/admin/staff', admin.createStaff, true],
  ['PATCH', '/admin/staff/:id', admin.updateStaff, true],
  ['GET', '/admin/school-years', admin.listSchoolYearsAdmin, true],
  ['POST', '/admin/school-years', admin.createSchoolYear, true],
  ['PATCH', '/admin/school-years/:id', admin.updateSchoolYear, true],
  ['POST', '/admin/calendar', admin.createCalendarEvent, true],
  ['DELETE', '/admin/calendar/:id', admin.deleteCalendarEvent, true],
  ['POST', '/admin/announcements', admin.createAnnouncement, true],
  ['DELETE', '/admin/announcements/:id', admin.deleteAnnouncement, true],
  ['GET', '/admin/inquiries', admin.listInquiries, true],
  ['PATCH', '/admin/inquiries/:id', admin.updateInquiry, true],

  // owner only
  ['GET', '/finance/balances', finance.balances, true],
  ['GET', '/finance/summary', finance.summary, true],
  ['GET', '/finance/enrollments/:id', finance.getEnrollmentMoney, true],
  ['POST', '/finance/enrollments/:id/payments', finance.recordPayment, true],
  ['PUT', '/finance/enrollments/:id/tuition', finance.setEnrollmentTuition, true],
  ['PUT', '/finance/enrollments/:id/plan', finance.setPlan, true],
  ['POST', '/finance/payments/:id/confirm', finance.confirmPayment, true],
  ['GET', '/finance/pending', finance.pending, true],
].map(([method, pattern, handler, needsAuth]) => ({
  method, handler, needsAuth, re: new RegExp(`^${pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`),
}));

export function createApi({ now = () => new Date() } = {}) {
  return async function handleApi(request, env) {
    const url = new URL(request.url);
    try {
      // Website interest forms (home, admissions). Kept at the path the pages already use.
      if (url.pathname === '/api/prep/inquiries') return await pub.inquiry(request, env, now());

      const path = url.pathname.slice(PREFIX.length) || '/';
      if (!env.DB) throw fail(503, 'DB_NOT_CONFIGURED', 'The members area is not set up yet.');
      let params = null;
      const route = routes.find((r) => r.method === request.method && (params = r.re.exec(path)));
      if (!route) {
        if (routes.some((r) => r.re.test(path))) throw fail(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.');
        throw fail(404, 'NOT_FOUND', 'Not found.');
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') requireSameOrigin(request, url);
      const t = now();
      const c = { request, url, env, db: env.DB, now: t, params: params.groups ?? {}, auth: null };
      if (route.needsAuth) c.auth = await auth.getAuth(request, env.DB, t);
      return await route.handler(c);
    } catch (e) {
      if (e instanceof ApiError) return errorResponse(e);
      console.error('api error', e?.stack ?? e);
      return errorResponse(fail(500, 'INTERNAL', 'Something went wrong. Please try again.'));
    }
  };
}
export const handleApi = createApi();
