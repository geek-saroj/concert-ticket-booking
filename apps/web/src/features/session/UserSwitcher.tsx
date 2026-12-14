import { useSession } from './SessionProvider.tsx';

/** Lets a reviewer act as different users, for example to race two of them for the last ticket. */
export function UserSwitcher() {
  const { user, users, switchUser } = useSession();

  return (
    <label className="flex items-center gap-2 text-sm text-slate-600">
      <span className="hidden sm:inline">Signed in as</span>
      <select
        className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm font-medium text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
        aria-label="Signed in as"
        value={user.id}
        onChange={(event) => {
          switchUser(event.target.value);
        }}
      >
        {users.map((candidate) => (
          <option key={candidate.id} value={candidate.id}>
            {candidate.name}
          </option>
        ))}
      </select>
    </label>
  );
}
