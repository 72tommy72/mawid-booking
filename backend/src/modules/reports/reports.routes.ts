import { z } from 'zod';
import { createRouter } from '../../core/http';
import { offsetQuery } from '../../core/pagination';
import * as reports from './reports.service';
import { CreateReportBody, ReportSchema } from './reports.service';

const r = createRouter('/api/v1', ['Reports']);

r.post('/reports', {
    summary: 'Report a review or a service that breaks the rules',
    description:
        'Administrators review reports and may hide the review or unpublish the service; you are told the ' +
        'outcome in your notifications. One report per user and content (409 ALREADY_REPORTED); your own ' +
        'content cannot be reported (422 REPORT_OWN_CONTENT).',
    auth: 'required',
    request: { body: CreateReportBody },
    status: 201,
    response: ReportSchema,
    errors: [404, 409, 422],
    handler: ({ user, body }) => reports.createReport(user, body),
});

r.get('/me/reports', {
    summary: 'Reports you filed and their status',
    auth: 'required',
    request: { query: z.object({ ...offsetQuery }) },
    response: ReportSchema,
    paginated: true,
    handler: ({ user, query }) => reports.listMyReports(user, query),
});

export default r.router;
