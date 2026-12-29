import { UI_SOURCE } from '@hyllahq/api-types/attributeOwnership';
import { modelLabeller } from '../locales/modelLabels';
import {
  type PortalFileSubmissionResult,
  supplierPortalContract
} from '@hyllahq/api-types/supplierPortalContract';
import { implement } from '@orpc/server';
import type { AppDependencies } from '../../app';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import type { ChangeRequestDb } from '../changeRequests/db/changeRequestsDatabase';
import { keyOf } from '../values/valueService';
import { toApi, toStored } from '../values/valuesOrpc';
import { readTitles } from '../variants/variantTree';
import {
  progressOf,
  eligibleRequestEntities,
  requestedAttributes,
  submissionsOf
} from './dataRequests';
import {
  checkItems,
  errorsOf,
  requireRequest,
  requireOpen,
  submitPortalRecord,
  suppliersOf,
  toStoredItems
} from './supplierPortalService';

import { previewSupplierFile, rowError, rowErrorsOf } from './supplierFile';
import { templateColumns, templateCsv } from './supplierTemplate';

type Context = AppDependencies & { event: AuthenticatedEvent };

const base = implement(supplierPortalContract).$context<Context>().use(enforceAccess);

const SENT = new Set(['draft', 'pending', 'rejected', 'withdrawn']);

const router = base.router({
  supplierPortal: {
    requests: base.supplierPortal.requests.handler(async ({ context }) => {
      const { db } = context;
      const suppliers = await suppliersOf(db, context.event.context.user.id);
      const result = [];
      for (const request of await db.suppliers.listDataRequestsOf(suppliers.map(s => s.id))) {
        const entities = await eligibleRequestEntities(db, request);
        const progress = progressOf(
          entities,
          await submissionsOf(db, request.workspace_id, entities)
        );
        result.push({
          id: request.id,
          workspace: request.workspace_id,
          workspace_name: (await db.workspaces.getWorkspace(request.workspace_id))?.name ?? '',
          supplier_name: suppliers.find(s => s.id === request.supplier_id)?.name ?? '',
          name: request.name,
          due_date: request.due_date,
          status: request.status,
          product_count: progress.product_count,
          sent_count: progress.sent_count,
          rejected_count: progress.rejected_count
        });
      }
      return result;
    }),

    request: base.supplierPortal.request.handler(async ({ input, context }) => {
      const { db } = context;
      const userId = context.event.context.user.id;
      const { request, supplier } = await requireRequest(db, userId, input.request_id);
      const ws = request.workspace_id;

      const attributes = await requestedAttributes(db, request);
      const entities = await eligibleRequestEntities(db, request);
      const submissions = await submissionsOf(db, ws, entities);
      const progress = progressOf(entities, submissions);
      const titles = await readTitles(
        db,
        ws,
        entities.map(entity => entity.entity_id)
      );

      const nameOf = await modelLabeller(db, ws, context.event);
      const products = [];
      for (const entity of entities) {
        const submission: ChangeRequestDb | undefined = submissions.get(entity.entity_id);
        let values: {
          attribute_id: string;
          locale: string;
          value: unknown;
          current: boolean;
        }[] = [];
        let errors: Record<string, string> = {};
        if (submission !== undefined && SENT.has(submission.status)) {
          const items = (await db.changeRequests.listItems(submission.id)).filter(item =>
            attributes.some(
              attribute =>
                attribute.id === item.attribute_id &&
                (attribute.localizable
                  ? request.locales.includes(toApi(item.locale))
                  : item.locale === '')
            )
          );
          values = items.map(item => ({
            attribute_id: item.attribute_id,
            locale: toApi(item.locale),
            value: item.value ?? null,
            current: false
          }));
          if (submission.status === 'rejected') {
            errors = await errorsOf(db, request, userId, entity.entity_id, items);
          }
        } else {
          for (const attribute of attributes) {
            for (const locale of attribute.localizable ? request.locales : ['*']) {
              const candidate = await db.values.getCandidate(
                keyOf(ws, {
                  entityId: entity.entity_id,
                  attributeId: attribute.id,
                  locale: toStored(locale),
                  channel: '',
                  source: UI_SOURCE
                })
              );
              if (candidate !== null && candidate.state !== 'rejected') {
                values.push({
                  attribute_id: attribute.id,
                  locale,
                  value: candidate.value ?? null,
                  current: true
                });
              }
            }
          }
        }
        products.push({
          id: entity.entity_id,
          title: titles.get(entity.entity_id) ?? entity.entity_id,
          values,
          submission:
            submission === undefined
              ? null
              : {
                  status: submission.status,
                  comment: submission.decision_comment,
                  errors,
                  decided_at: submission.decided_at?.toISOString() ?? null
                }
        });
      }

      return {
        id: request.id,
        workspace: ws,
        workspace_name: (await db.workspaces.getWorkspace(ws))?.name ?? '',
        supplier_name: supplier.name,
        name: request.name,
        due_date: request.due_date,
        status: request.status,
        product_count: progress.product_count,
        sent_count: progress.sent_count,
        rejected_count: progress.rejected_count,
        instructions: request.instructions,
        attributes: attributes.map(attribute => ({
          id: attribute.id,
          code: attribute.code,
          label: nameOf(attribute),
          description: attribute.description,
          type: attribute.type,
          config: attribute.config,
          localizable: attribute.localizable
        })),
        locales: request.locales,
        products
      };
    }),

    template: base.supplierPortal.template.handler(async ({ input, context }) => {
      const { db } = context;
      const { request, supplier } = await requireRequest(
        db,
        context.event.context.user.id,
        input.request_id
      );
      const attributes = await requestedAttributes(db, request);
      const entities = await eligibleRequestEntities(db, request);
      const ids = entities.map(entity => entity.entity_id);
      const titles = await readTitles(db, request.workspace_id, ids);
      return {
        filename: `${supplier.code}-${request.id.slice(0, 8)}.csv`,
        content: templateCsv(
          attributes,
          request.locales,
          ids.map(id => ({ id, title: titles.get(id) ?? id }))
        )
      };
    }),

    previewFile: base.supplierPortal.previewFile.handler(async ({ input, context }) => {
      const userId = context.event.context.user.id;
      const { request } = await requireRequest(context.db, userId, input.request_id);
      return previewSupplierFile(
        context.db,
        request,
        userId,
        input.file,
        context.config.transfers.maxFileBytes,
        input.sheet,
        input.header_row
      );
    }),

    submitRows: base.supplierPortal.submitRows.handler(async ({ input, context }) => {
      const { db } = context;
      const userId = context.event.context.user.id;
      const { request } = await requireRequest(db, userId, input.request_id);
      requireOpen(request);
      const columns = templateColumns(await requestedAttributes(db, request), request.locales);
      const counts = new Map<string, number>();
      for (const row of input.rows) counts.set(row.entity_id, (counts.get(row.entity_id) ?? 0) + 1);
      const results: PortalFileSubmissionResult[] = [];
      for (const { row, entity_id, items } of input.rows) {
        const result: PortalFileSubmissionResult = { row, entity_id, status: 'error', errors: [] };
        if ((counts.get(entity_id) ?? 0) > 1) {
          result.errors = [rowError('Record appears more than once', 'id')];
        } else {
          try {
            await submitPortalRecord(db, userId, request.id, entity_id, items);
            result.status = 'pending';
          } catch (error) {
            result.errors = rowErrorsOf(error, columns);
          }
        }
        results.push(result);
      }
      return results;
    }),

    validate: base.supplierPortal.validate.handler(async ({ input, context }) => {
      const { db } = context;
      const userId = context.event.context.user.id;
      const { request } = await requireRequest(db, userId, input.request_id);
      await checkItems(db, request, input.entity_id, input.items);
      return {
        errors: await errorsOf(db, request, userId, input.entity_id, toStoredItems('', input.items))
      };
    }),

    submit: base.supplierPortal.submit.handler(({ input, context }) =>
      submitPortalRecord(
        context.db,
        context.event.context.user.id,
        input.request_id,
        input.entity_id,
        input.items
      )
    )
  }
});

export const createSupplierPortalHandler = (deps: AppDependencies) =>
  createOrpcHandler(router, event => ({
    ...deps,
    event: event as AuthenticatedEvent
  }));
