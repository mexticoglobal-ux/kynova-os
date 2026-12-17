import clsx from "clsx";

// The KYNOVA wordmark: the gold open-circle K and the name, shared across the app and public site.
export function Brand({ name, className }: { name: string; className?: string }) {
  return (
    <span
      className={clsx(
        "inline-flex items-center gap-2 font-display font-bold tracking-tight",
        className,
      )}
    >
      <svg
        aria-hidden="true"
        className="h-5 w-5 shrink-0 text-accent"
        viewBox="0 0 24 24"
        fill="none"
      >
        <path
          d="M17.8 4.6a9.2 9.2 0 1 0 1.4 2.6"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <path
          d="M9 7.4v9.2m6-9-6 4.4 6 4.5"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {name}
    </span>
  );
}
