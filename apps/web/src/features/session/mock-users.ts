export interface MockUser {
  id: string;
  name: string;
}

// The assignment allows mocked users: these stand in for signed-in accounts.
// The id travels to the API in the X-User-Id header.
const ALICE: MockUser = { id: 'a11ce000-0000-4000-8000-000000000001', name: 'Alice' };
const BOB: MockUser = { id: 'b0b00000-0000-4000-8000-000000000002', name: 'Bob' };
const CAROL: MockUser = { id: 'ca401000-0000-4000-8000-000000000003', name: 'Carol' };
const DAVE: MockUser = { id: 'da7e0000-0000-4000-8000-000000000004', name: 'Dave' };
const ERIN: MockUser = { id: 'e2140000-0000-4000-8000-000000000005', name: 'Erin' };
const FRANK: MockUser = { id: 'f2a4c000-0000-4000-8000-000000000006', name: 'Frank' };

export const MOCK_USERS: readonly MockUser[] = [ALICE, BOB, CAROL, DAVE, ERIN, FRANK];
export const DEFAULT_USER = ALICE;
