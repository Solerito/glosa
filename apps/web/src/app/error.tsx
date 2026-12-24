"use client";

import { ErrorView } from "../components/error-view";

export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return <ErrorView onRetry={retry} />;
}
