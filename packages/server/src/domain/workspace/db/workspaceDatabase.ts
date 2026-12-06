export type WorkspaceDb = {
  id: string;
  name: string;
  created_at: Date;
};

export type WorkspaceDatabase = {
  listWorkspaces(): Promise<WorkspaceDb[]>;
  getWorkspace(id: string): Promise<WorkspaceDb | null>;
};
