import { handlers } from '../../src/jobs/handlers';
import { processAvailableJobs } from '../../src/jobs/runner';

/** Runs every due job (and the jobs they enqueue) until the outbox is empty. */
export async function drainJobs(): Promise<number> {
    let total = 0;
    for (let n = await processAvailableJobs(handlers, 50); n > 0; n = await processAvailableJobs(handlers, 50))
        total += n;
    return total;
}
