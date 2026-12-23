import { Component, type ErrorInfo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { RefreshCw, RotateCcw } from "lucide-react";
import { ErrorNotice } from "@/Components/ErrorNotice";
import { Button } from "@/Components/Ui";
import { reportRenderError } from "@/Features/Telemetry/Telemetry";

interface Props {
  children: ReactNode;
  /** Changing it (another page, another drawer) renders the children again after a failure. */
  resetKey?: unknown;
  className?: string;
}

/**
 * A render failure below shows in place, with a retry, instead of unmounting the whole app: React
 * removes every component up to the nearest boundary, so without one a page's error blanks the shell.
 */
export class ErrorBoundary extends Component<Props, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("CiteMine failed to render", error, info.componentStack);
    reportRenderError(error, info.componentStack);
  }

  componentDidUpdate(previous: Props): void {
    if (this.state.error != null && previous.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render(): ReactNode {
    if (this.state.error == null) return this.props.children;
    return (
      <RenderFailure
        error={this.state.error}
        className={this.props.className}
        onRetry={() => this.setState({ error: null })}
      />
    );
  }
}

function RenderFailure({ error, className, onRetry }: { error: Error; className?: string; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <ErrorNotice className={className} title={t("errors.renderTitle")} where="render_boundary" message={error.message}>
      <Button variant="soft" icon={RotateCcw} onClick={onRetry}>
        {t("common.retry")}
      </Button>
      <Button variant="soft" icon={RefreshCw} onClick={() => window.location.reload()}>
        {t("common.reload")}
      </Button>
    </ErrorNotice>
  );
}
