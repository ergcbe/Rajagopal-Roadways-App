import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { DatabaseClient } from '../../db/pool.js';
import { requireCapability } from '../../plugins/rbac.js';
import {
  activateLrBook,
  confirmDailyOpeningPhysicalLeaf,
  correctLrBookSequence,
  getCurrentLrStatus,
  initializeDailyOpening,
  listLrBooks,
  listLrLeafEvents,
  LrDomainError,
  recordUnusedLeafEvent,
  registerLrBook,
  retireLrBook,
  verifyLrBook,
} from './service.js';

const unusedLeafTypeSchema = z.enum([
  'unused_leaf_cancelled',
  'spoiled_leaf',
  'skipped_leaf',
  'unused_quarantined',
]);

const cutoverDispositionSchema = z
  .object({
    fromNumber: z.number().int().min(1).max(999999),
    toNumber: z.number().int().min(1).max(999999),
    disposition: z.enum([
      'physically_issued_pre_cutover',
      'unused_leaf_cancelled',
      'spoiled_leaf',
      'skipped_leaf',
      'unused_quarantined',
    ]),
    reason: z.string().trim().min(10).max(500),
  })
  .strict();

const interveningDispositionSchema = z
  .object({
    lrNumber: z.number().int().min(1).max(999999),
    disposition: unusedLeafTypeSchema,
    reason: z.string().trim().min(10).max(500),
  })
  .strict();

// Strict schema: physicalVerified and activateNow shortcuts are explicitly prohibited on registration
const registerBookSchema = z
  .object({
    counterId: z.string().uuid(),
    lrPrefix: z.string().trim().min(1).max(10).default('CBE'),
    rangeStart: z.number().int().min(1).max(999999),
    rangeEnd: z.number().int().min(1).max(999999),
    startingNumber: z.number().int().min(1).max(999999).optional(),
    clientMutationId: z.string().uuid().optional(),
  })
  .strict();

const verifyBookSchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    verificationNotes: z.string().trim().min(10).max(500),
    cutoverDispositions: z.array(cutoverDispositionSchema).default([]),
    clientMutationId: z.string().uuid().optional(),
  })
  .strict();

const activateBookSchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    clientMutationId: z.string().uuid().optional(),
  })
  .strict();

const retireBookSchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    reason: z.string().trim().min(10).max(500),
    clientMutationId: z.string().uuid().optional(),
  })
  .strict();

const correctSequenceSchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    newNextNumber: z.number().int().min(1).max(1000000),
    correctionReason: z.string().trim().min(10).max(500),
    interveningDispositions: z.array(interveningDispositionSchema).min(1),
    clientMutationId: z.string().uuid().optional(),
  })
  .strict();

const openDaySchema = z
  .object({
    counterId: z.string().uuid().optional(),
    notes: z.string().trim().max(500).optional(),
    clientMutationId: z.string().uuid().optional(),
  })
  .strict();

const confirmOpeningSchema = z
  .object({
    counterId: z.string().uuid().optional(),
    observedPhysicalLeafNumber: z.number().int().min(1).max(999999),
    notes: z.string().trim().max(500).optional(),
    clientMutationId: z.string().uuid().optional(),
  })
  .strict();

const createLeafEventSchema = z
  .object({
    lrBookId: z.string().uuid(),
    lrNumber: z.number().int().min(1).max(999999),
    eventType: unusedLeafTypeSchema,
    reason: z.string().trim().min(10).max(500),
    interveningDispositions: z.array(interveningDispositionSchema).optional(),
    clientMutationId: z.string().uuid().optional(),
  })
  .strict();

const bookIdParamsSchema = z.object({
  id: z.string().uuid(),
});

const listBooksQuerySchema = z.object({
  depotId: z.string().uuid().optional(),
  counterId: z.string().uuid().optional(),
  status: z.enum(['active', 'exhausted', 'retired']).optional(),
});

const listLeafEventsQuerySchema = z.object({
  lrBookId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const currentQuerySchema = z.object({
  counterId: z.string().uuid().optional(),
});

function handleLrError(err: unknown, reply: FastifyReply) {
  if (err instanceof LrDomainError) {
    return reply.code(err.statusCode).send({ error: err.error, message: err.message });
  }
  throw err;
}

export async function registerLrRoutes(app: FastifyInstance, db: DatabaseClient): Promise<void> {
  app.get(
    '/api/v1/lr/books',
    { preHandler: [app.requireAuth, requireCapability('manage_lr_books')] },
    async (request, reply) => {
      const parsed = listBooksQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Invalid book filter.' });
      }
      const books = await listLrBooks(db, parsed.data);
      return reply.code(200).send({ books });
    }
  );

  app.post(
    '/api/v1/lr/books',
    { preHandler: [app.requireAuth, requireCapability('manage_lr_books')] },
    async (request, reply) => {
      const parsed = registerBookSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
        });
      }
      try {
        const res = await registerLrBook(db, request.auth!, parsed.data);
        return reply.code(res.statusCode).send(res.body);
      } catch (err) {
        return handleLrError(err, reply);
      }
    }
  );

  app.post(
    '/api/v1/lr/books/:id/verify',
    { preHandler: [app.requireAuth, requireCapability('manage_lr_books')] },
    async (request, reply) => {
      const params = bookIdParamsSchema.safeParse(request.params);
      const body = verifyBookSchema.safeParse(request.body);
      if (!params.success || !body.success) {
        return reply.code(400).send({
          error: 'VALIDATION_ERROR',
          message: 'Valid book ID, expectedVersion, verificationNotes (>=10 chars), and cutoverDispositions are required.',
        });
      }
      try {
        const res = await verifyLrBook(db, request.auth!, {
          bookId: params.data.id,
          ...body.data,
        });
        return reply.code(res.statusCode).send(res.body);
      } catch (err) {
        return handleLrError(err, reply);
      }
    }
  );

  app.post(
    '/api/v1/lr/books/:id/activate',
    { preHandler: [app.requireAuth, requireCapability('manage_lr_books')] },
    async (request, reply) => {
      const params = bookIdParamsSchema.safeParse(request.params);
      const body = activateBookSchema.safeParse(request.body);
      if (!params.success || !body.success) {
        return reply.code(400).send({
          error: 'VALIDATION_ERROR',
          message: 'Valid book ID and expectedVersion are required.',
        });
      }
      try {
        const res = await activateLrBook(db, request.auth!, {
          bookId: params.data.id,
          ...body.data,
        });
        return reply.code(res.statusCode).send(res.body);
      } catch (err) {
        return handleLrError(err, reply);
      }
    }
  );

  app.post(
    '/api/v1/lr/books/:id/retire',
    { preHandler: [app.requireAuth, requireCapability('manage_lr_books')] },
    async (request, reply) => {
      const params = bookIdParamsSchema.safeParse(request.params);
      const body = retireBookSchema.safeParse(request.body);
      if (!params.success || !body.success) {
        return reply.code(400).send({
          error: 'VALIDATION_ERROR',
          message: 'Valid book ID, expectedVersion, and reason (>=10 chars) are required.',
        });
      }
      try {
        const res = await retireLrBook(db, request.auth!, {
          bookId: params.data.id,
          ...body.data,
        });
        return reply.code(res.statusCode).send(res.body);
      } catch (err) {
        return handleLrError(err, reply);
      }
    }
  );

  app.post(
    '/api/v1/lr/books/:id/correct-sequence',
    { preHandler: [app.requireAuth, requireCapability('manage_lr_books')] },
    async (request, reply) => {
      const params = bookIdParamsSchema.safeParse(request.params);
      const body = correctSequenceSchema.safeParse(request.body);
      if (!params.success || !body.success) {
        return reply.code(400).send({
          error: 'VALIDATION_ERROR',
          message: 'Valid book ID, expectedVersion, newNextNumber, correctionReason (>=10 chars), and explicit interveningDispositions are required.',
        });
      }
      try {
        const res = await correctLrBookSequence(db, request.auth!, {
          bookId: params.data.id,
          ...body.data,
        });
        return reply.code(res.statusCode).send(res.body);
      } catch (err) {
        return handleLrError(err, reply);
      }
    }
  );

  app.get(
    '/api/v1/lr/current',
    { preHandler: [app.requireAuth, requireCapability('open_daily_lr')] },
    async (request, reply) => {
      const query = currentQuerySchema.safeParse(request.query);
      if (!query.success) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Invalid counterId.' });
      }
      try {
        const current = await getCurrentLrStatus(db, request.auth!, query.data.counterId);
        return reply.code(200).send(current);
      } catch (err) {
        return handleLrError(err, reply);
      }
    }
  );

  app.post(
    '/api/v1/lr/open-day',
    { preHandler: [app.requireAuth, requireCapability('open_daily_lr')] },
    async (request, reply) => {
      const body = openDaySchema.safeParse(request.body ?? {});
      if (!body.success) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Invalid open-day payload.' });
      }
      try {
        const res = await initializeDailyOpening(db, request.auth!, body.data);
        return reply.code(res.statusCode).send(res.body);
      } catch (err) {
        return handleLrError(err, reply);
      }
    }
  );

  app.post(
    '/api/v1/lr/open-day/confirm',
    { preHandler: [app.requireAuth, requireCapability('open_daily_lr')] },
    async (request, reply) => {
      const body = confirmOpeningSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({
          error: 'VALIDATION_ERROR',
          message: 'observedPhysicalLeafNumber is required to confirm physical opening.',
        });
      }
      try {
        const res = await confirmDailyOpeningPhysicalLeaf(db, request.auth!, body.data);
        return reply.code(res.statusCode).send(res.body);
      } catch (err) {
        return handleLrError(err, reply);
      }
    }
  );

  app.get(
    '/api/v1/lr/leaf-events',
    { preHandler: [app.requireAuth, requireCapability('cancel_unused_leaf')] },
    async (request, reply) => {
      const query = listLeafEventsQuerySchema.safeParse(request.query);
      if (!query.success) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Invalid leaf-events filter.' });
      }
      try {
        const leafEvents = await listLrLeafEvents(db, request.auth!, query.data);
        return reply.code(200).send({ leafEvents });
      } catch (err) {
        return handleLrError(err, reply);
      }
    }
  );

  app.post(
    '/api/v1/lr/leaf-events',
    { preHandler: [app.requireAuth, requireCapability('cancel_unused_leaf')] },
    async (request, reply) => {
      const body = createLeafEventSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({
          error: 'VALIDATION_ERROR',
          message: body.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
        });
      }
      try {
        const res = await recordUnusedLeafEvent(db, request.auth!, body.data);
        return reply.code(res.statusCode).send(res.body);
      } catch (err) {
        return handleLrError(err, reply);
      }
    }
  );
}
