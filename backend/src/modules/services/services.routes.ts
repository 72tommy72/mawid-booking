import { z } from 'zod';
import { createRouter } from '../../core/http';
import { idParams, zId } from '../../core/schemas';
import { ImageSchema } from '../../media/dto';
import { uploaded } from '../../media/upload';
import * as media from '../media/media.service';
import { MAX_SERVICE_IMAGES, ReorderImagesBody } from '../media/media.service';
import { Role } from '../../generated/prisma/client';
import {
    CreateServiceBody,
    ListServicesQuery,
    OwnServicesQuery,
    ServiceSchema,
    UpdateServiceBody,
} from './services.schemas';
import * as services from './services.service';

const r = createRouter('/api/v1/services', ['Services']);

r.get('/', {
    summary: 'Browse services',
    cache: 'public, max-age=60',
    request: { query: ListServicesQuery },
    response: ServiceSchema,
    paginated: true,
    handler: ({ query }) => services.listServices(query),
});

r.get('/mine', {
    summary: 'Your services, including archived ones (providers)',
    auth: 'required',
    roles: [Role.PROVIDER],
    request: { query: OwnServicesQuery },
    response: ServiceSchema,
    paginated: true,
    handler: ({ user, query }) => services.listOwnServices(user, query),
});

r.get('/:id', {
    summary: 'Service details',
    cache: 'public, max-age=60',
    description: 'Archived services are visible only to their provider and admins.',
    auth: 'optional',
    request: { params: idParams },
    response: ServiceSchema,
    handler: ({ params, user }) => services.getService(params.id, user),
});

r.post('/', {
    summary: 'Create a service (providers)',
    auth: 'required',
    roles: [Role.PROVIDER],
    request: { body: CreateServiceBody },
    status: 201,
    response: ServiceSchema,
    location: (s: { id: string }) => `/api/v1/services/${s.id}`,
    handler: ({ user, body }) => services.createService(user, body),
});

r.patch('/:id', {
    summary: 'Update one of your services',
    auth: 'required',
    roles: [Role.PROVIDER, Role.ADMIN],
    request: { params: idParams, body: UpdateServiceBody },
    response: ServiceSchema,
    handler: ({ user, params, body }) => services.updateService(user, params.id, body),
});

r.delete('/:id', {
    summary: 'Archive one of your services',
    description:
        'Hides it from the catalog and blocks new bookings; history is kept. Restore with PATCH { isActive: true }.',
    auth: 'required',
    roles: [Role.PROVIDER, Role.ADMIN],
    request: { params: idParams },
    status: 204,
    handler: ({ user, params }) => services.archiveService(user, params.id),
});

const imageParams = z.object({ id: zId, imageId: zId });

r.post('/:id/images', {
    summary: 'Add a photo to one of your services',
    description:
        `multipart/form-data with the image in \`file\` (JPEG, PNG or WebP, at most MEDIA_MAX_UPLOAD_MB, default 5 MB). ` +
        `It is stored as WebP (full size and a thumbnail) without its metadata (EXIF, GPS). ` +
        `At most ${MAX_SERVICE_IMAGES} images per service; new images go last.`,
    auth: 'required',
    roles: [Role.PROVIDER, Role.ADMIN],
    request: { params: idParams },
    upload: { field: 'file', description: 'JPEG, PNG or WebP image' },
    status: 201,
    response: ImageSchema,
    handler: ({ user, params, file }) => media.addServiceImage(user, params.id, uploaded(file)),
});

r.put('/:id/images/order', {
    summary: "Reorder a service's photos (the first is the cover)",
    auth: 'required',
    roles: [Role.PROVIDER, Role.ADMIN],
    request: { params: idParams, body: ReorderImagesBody },
    response: z.array(ImageSchema),
    handler: ({ user, params, body }) => media.reorderServiceImages(user, params.id, body.imageIds),
});

r.delete('/:id/images/:imageId', {
    summary: 'Remove a photo from one of your services',
    auth: 'required',
    roles: [Role.PROVIDER, Role.ADMIN],
    request: { params: imageParams },
    status: 204,
    handler: ({ user, params }) => media.deleteServiceImage(user, params.id, params.imageId),
});

export default r.router;
