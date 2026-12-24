import { Component, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

type Props = {
  children: ReactNode;
  /** What failed, in the reader's words. Without it, the whole page did. */
  part?: string;
  /** Tries again when this changes, such as on the way to another page. */
  resetOn?: string;
};

/** Keeps one broken part from emptying the whole screen, and says what went wrong. */
export class Guard extends Component<Props, { error: unknown; failed: boolean }> {
  override state = { error: null as unknown, failed: false };

  static getDerivedStateFromError(error: unknown) {
    return { error, failed: true };
  }

  override componentDidUpdate(before: Props) {
    if (this.state.failed && before.resetOn !== this.props.resetOn) this.setState({ error: null, failed: false });
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return <Broken error={this.state.error} part={this.props.part} />;
  }
}

function Broken({ error, part }: { error: unknown; part: string | undefined }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="m-1 flex flex-col gap-3 border-l-4 border-hot bg-surface p-4 text-sm">
      <p className="font-semibold">{part === undefined ? t("broken.page") : t("broken.part", { part })}</p>
      <p>{t("broken.safe")}</p>
      <p className="text-muted break-words select-all">{error instanceof Error ? `${error.name}: ${error.message}` : String(error)}</p>
      <button type="button" className="btn-secondary" onClick={() => window.location.reload()}>
        {t("broken.reload")}
      </button>
    </div>
  );
}
