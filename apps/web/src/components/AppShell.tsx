import { Link, NavLink, Outlet } from 'react-router';
import { UserSwitcher } from '../features/session/UserSwitcher.tsx';

const navLinkClass = ({ isActive }: { isActive: boolean }) =>
  `whitespace-nowrap rounded-lg px-2 py-1.5 text-sm font-medium transition sm:px-3 ${
    isActive ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:text-slate-900'
  }`;

export function AppShell() {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-4 py-3 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-6">
            <Link to="/" className="text-lg font-bold tracking-tight text-indigo-700">
              Encore
            </Link>
            <nav aria-label="Main" className="flex items-center gap-1">
              <NavLink to="/" end className={navLinkClass}>
                Concerts
              </NavLink>
              <NavLink to="/bookings" end className={navLinkClass}>
                My bookings
              </NavLink>
            </nav>
          </div>
          <UserSwitcher />
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10">
        <Outlet />
      </main>

      <footer className="border-t border-slate-200 py-6 text-center text-xs text-slate-500">
        Demo system: users are mocked and payments are simulated. No real charges are made.
      </footer>
    </div>
  );
}
