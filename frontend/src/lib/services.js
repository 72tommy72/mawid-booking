import { allPages } from '../api/client.js';

export const myServices = (includeArchived = false) => allPages('/services/mine', { includeArchived: String(includeArchived) });
