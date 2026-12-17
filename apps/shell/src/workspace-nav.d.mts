export interface WorkspaceLink { label: string; path: string; icon: string }
export interface WorkspaceGroup { label: string; links: WorkspaceLink[] }
export const groups: WorkspaceGroup[];
export function activeLink(url: string): WorkspaceLink | undefined;
