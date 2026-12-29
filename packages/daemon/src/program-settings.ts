type Read = (place: string) => string | null;
export const namedModel = (_program: string, _read: Read): string | undefined => undefined;
export const usesOwnAddress = (_program: string, _read: Read): boolean => false;
export const savedPermissions = (_program: string, _content: unknown): string[] => [];
export const withoutPermission = (_program: string, _content: unknown, _rule: string): unknown => null;
export const connectedServices = (_program: string, _read: Read, _workspace: string): { name: string; at: string | null }[] => [];
export const instructionsAbove = (_workspace: string): string[] => [];
