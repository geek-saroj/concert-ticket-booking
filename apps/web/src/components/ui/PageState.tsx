import type { ReactNode } from 'react';
import { ApiError } from '../../api/client.ts';
import { Button } from './Button.tsx';
import { Spinner } from './Spinner.tsx';

export function LoadingState({ label }: { label: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-3 py-24 text-slate-500">
      <Spinner className="size-5" />
      <span>{label}</span>
    </div>
  );
}

interface ErrorStateProps {
  error: unknown;
  /** Shown instead of the generic message when the API answers 404. */
  notFoundMessage: string;
  onRetry: () => void;
  children?: ReactNode;
}

/** A failed page load: a clear dead end for "not found", a retry for anything else. */
export function ErrorState({ error, notFoundMessage, onRetry, children }: ErrorStateProps) {
  const notFound = error instanceof ApiError && error.status === 404;
  const message = error instanceof Error ? error.message : 'Something went wrong.';

  return (
    <div className="mx-auto max-w-md py-24 text-center">
      <p className="text-lg font-semibold text-slate-900">
        {notFound ? notFoundMessage : 'This page could not be loaded.'}
      </p>
      {!notFound && <p className="mt-2 text-sm text-slate-600">{message}</p>}
      <div className="mt-6 flex justify-center gap-3">
        {!notFound && <Button onClick={onRetry}>Try again</Button>}
        {children}
      </div>
    </div>
  );
}
