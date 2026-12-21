import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';
import { capabilitySchema } from './permissions';

/**
 * Ids that cannot name a workspace, because the web app uses them as the first segment of its own
 * URLs (workspace URLs start with the workspace id).
 */
export const RESERVED_WORKSPACE_IDS = [
  'admin',
  'api',
  'assets',
  'login',
  'new',
  'settings',
  'workspaces'
] as const;

/** A workspace id: lower case letters, digits and inner hyphens; it appears in every URL. */
export const workspaceIdSchema = z
  .string()
  .regex(
    /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/,
    'Use 1-40 lower case letters, digits and hyphens, not at the start or end'
  )
  .refine(
    id => !(RESERVED_WORKSPACE_IDS as readonly string[]).includes(id),
    'This identifier is reserved'
  );

/** What a workspace is for, shown beside its name so that people do not mix them up. */
export const WORKSPACE_ENVIRONMENTS = ['production', 'staging', 'demo'] as const;
export const workspaceEnvironmentSchema = z.enum(WORKSPACE_ENVIRONMENTS);
export type WorkspaceEnvironment = z.infer<typeof workspaceEnvironmentSchema>;

/** The colours an avatar can be given. */
export const WORKSPACE_COLOURS = [
  'red',
  'orange',
  'amber',
  'green',
  'teal',
  'blue',
  'purple',
  'pink'
] as const;
export const workspaceColourSchema = z.enum(WORKSPACE_COLOURS);
export type WorkspaceColour = z.infer<typeof workspaceColourSchema>;

const workspaceSchema = z.object({
  id: z.string().describe('Stable identifier, used in API paths'),
  name: z.string(),
  created_at: z.string(),
  environment: workspaceEnvironmentSchema
    .nullable()
    .describe('What the workspace is for; null when it is not marked'),
  avatar_colour: workspaceColourSchema
    .nullable()
    .describe('Colour of the avatar; null when it gets one from the identifier'),
  roles: z.array(z.string()).describe('Ids of the roles the current user holds here'),
  capabilities: z
    .array(capabilitySchema)
    .describe('What the current user may do in the workspace as a whole'),
  grants: z
    .array(
      z.object({
        capabilities: z.array(capabilitySchema),
        catalogs: z.array(z.string()).describe('Empty when the grant covers the whole workspace'),
        locales: z.array(z.string()).describe('Empty when the grant covers all locales'),
        attribute_groups: z
          .array(z.string())
          .describe('Ids of attribute groups; empty when the grant covers all attributes')
      })
    )
    .describe('What the current user holds, to run the same permission check as the server'),
  must_propose: z
    .object({
      all: z.boolean().describe('The user may not save, only propose, whatever they change'),
      attribute_groups: z
        .array(z.string())
        .describe('Ids of attribute groups whose values must be proposed by everyone')
    })
    .optional()
    .describe('Set when the change policy makes the user propose changes instead of saving them')
});

export const setupStepSchema = z.enum([
  'locales',
  'erp_import',
  'data_model',
  'channels',
  'invitations'
]);
export const setupStatusSchema = z.enum(['pending', 'completed', 'skipped']);
export const setupProgressSchema = z.record(setupStepSchema, setupStatusSchema);
export type SetupStep = z.infer<typeof setupStepSchema>;
export type SetupStatus = z.infer<typeof setupStatusSchema>;
export type SetupProgress = z.infer<typeof setupProgressSchema>;

/**
 * The workspaces the current user can use: all for administrators, otherwise those they hold a
 * role in. Administrators create workspaces and become their workspace admin.
 */
export const workspacesContract = {
  workspaces: {
    list: oc
      .meta(access('session'))
      .route({ method: 'GET', path: '/workspaces' })
      .output(z.array(workspaceSchema)),
    create: oc
      .meta(access('admin'))
      .route({ method: 'POST', path: '/workspaces', successStatus: 201 })
      .input(
        z.object({
          id: workspaceIdSchema.describe('Becomes the first segment of the workspace URLs'),
          name: z.string().trim().min(1).max(100),
          environment: workspaceEnvironmentSchema.nullish(),
          avatar_colour: workspaceColourSchema.nullish()
        })
      )
      .output(workspaceSchema),
    update: oc
      .meta(access({ capability: 'members.manage', session: true }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}',
        description:
          'Marks the workspace as production, staging or demo and sets the colour of its avatar. Fields left out are kept; null clears one. Requires member management.'
      })
      .input(
        z.object({
          workspace: z.string(),
          environment: workspaceEnvironmentSchema.nullish(),
          avatar_colour: workspaceColourSchema.nullish()
        })
      )
      .output(workspaceSchema),
    getSetup: oc
      .meta(access({ capability: 'members.manage', session: true }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/setup',
        description:
          'Setup progress for the workspace. Requires schema editing and member management.'
      })
      .input(z.object({ workspace: z.string() }))
      .output(setupProgressSchema),
    setSetupStep: oc
      .meta(access({ capability: 'members.manage', session: true }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/setup/{step}',
        description:
          'Marks an individual setup step completed or skipped. Requires schema editing and member management.'
      })
      .input(
        z.object({
          workspace: z.string(),
          step: setupStepSchema,
          status: z.enum(['completed', 'skipped'])
        })
      )
      .output(z.object({ ok: z.boolean() }))
  }
};

export type Workspace = z.infer<typeof workspaceSchema>;
