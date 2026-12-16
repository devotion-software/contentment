// Test accounts that only ever exist in the throwaway store e2e/server.js makes.
export const PASSWORD = 'e2e-only-password-1';
export const USERS = { admin: 'admin@e2e.test', publisher: 'publisher@e2e.test', editor: 'editor@e2e.test' };
export const stateFile = (role) => `e2e/.auth/${role}.json`;
