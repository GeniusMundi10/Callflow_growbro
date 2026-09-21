export function Logo() {
  return (
    <span className="inline-flex items-center gap-2">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent text-ink">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none">
          <path
            d="M6.6 10.8c1.3 2.6 3.4 4.7 6 6l2-2c.25-.25.6-.33.93-.22 1.03.34 2.14.52 3.27.52.5 0 .9.4.9.9V19.5c0 .5-.4.9-.9.9C10.2 20.4 3.6 13.8 3.6 5.2c0-.5.4-.9.9-.9H8c.5 0 .9.4.9.9 0 1.13.18 2.24.52 3.27.11.33.03.68-.22.93l-2 2Z"
            fill="currentColor"
          />
        </svg>
      </span>
      <span className="text-base font-semibold tracking-tight text-ink">
        CallingFlow
      </span>
    </span>
  );
}
