import { Activity, useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { LogoMark, Wordmark } from "@/Components/Brand";
import { Button } from "@/Components/Ui";
import { api } from "@/Lib/Api/Client";
import { readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import { DataDirControl } from "@/Features/Settings/DataDirControl";
import { NetworkProxyPanel } from "@/Features/Settings/NetworkProxyPanel";
import { StepModels } from "@/Features/Onboarding/StepModels";
import { StepMcp } from "@/Features/Onboarding/StepMcp";
import { StepZotero } from "@/Features/Onboarding/StepZotero";
import { LocalModelsProgress } from "@/Features/LocalModels/LocalModelsProgress";
import { needsOnboarding, useSettingsStore } from "@/Stores/SettingsStore";
import type { NetworkProxyConfig } from "@/Lib/Api/Types";

type Step = 1 | 2 | 3 | 4 | 5;

const STEP_KEYS: ReadonlyArray<readonly [Step, string]> = [
  [1, "onboarding.stepLabelWelcome"],
  [2, "onboarding.stepLabelNetwork"],
  [3, "onboarding.stepLabelModels"],
  [4, "onboarding.stepLabelMcp"],
  [5, "onboarding.stepLabelZotero"],
];

export function OnboardingPage() {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { settings, loading, load } = useSettingsStore();
  const [step, setStep] = useState<Step>(1);
  const [hideMcpStep, setHideMcpStep] = useState(false);
  const [proxyDraft, setProxyDraft] = useState<NetworkProxyConfig>({ enabled: false, url: "", bypass: [] });
  const [savingProxy, setSavingProxy] = useState(false);
  const [proxyError, setProxyError] = useState<UiMessage | null>(null);
  // Track whether the user entered onboarding fresh so saving LLM in Step 3 does not
  // prematurely redirect them away from Step 4 (or when clicking Back from Step 4 to Step 3).
  const enteredFreshRef = useRef<boolean | null>(null);

  useEffect(() => {
    if (settings == null && !loading) void load();
  }, [load, loading, settings]);

  useEffect(() => {
    const controller = new AbortController();
    void api
      .getMcpClients(controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        const unavailableForDeployment = res.unavailableReason === "container" || res.unavailableReason === "remote";
        setHideMcpStep(unavailableForDeployment);
      })
      .catch(() => {
        /* StepMcp handles its own error state if reached. */
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (hideMcpStep && step === 4) setStep(5);
  }, [hideMcpStep, step]);

  useEffect(() => {
    if (settings == null) return;
    enteredFreshRef.current ??= needsOnboarding(settings);
    if (enteredFreshRef.current === false && !needsOnboarding(settings)) {
      navigate("/search", { replace: true });
    }
  }, [navigate, settings]);

  const handleProxyDraftChange = useCallback((next: NetworkProxyConfig) => {
    setProxyDraft(next);
    setProxyError(null);
  }, []);

  if (settings == null && loading) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted">{t("onboarding.loadingConfig")}</div>
    );
  }

  const handleSaveNetworkAndContinue = async () => {
    setSavingProxy(true);
    setProxyError(null);
    try {
      const savedProxy = settings?.network.proxy;
      const changed =
        savedProxy == null ||
        savedProxy.enabled !== proxyDraft.enabled ||
        savedProxy.url !== proxyDraft.url ||
        savedProxy.bypass.join(",") !== proxyDraft.bypass.join(",");
      if (changed) {
        await api.saveNetwork({ proxy: proxyDraft });
        await load();
      }
      setStep(3);
    } catch (err) {
      setProxyError(readError(err));
    } finally {
      setSavingProxy(false);
    }
  };

  const visibleSteps = hideMcpStep ? STEP_KEYS.filter(([idx]) => idx !== 4) : STEP_KEYS;

  return (
    <div className="flex min-h-full items-center justify-center bg-paper px-6 py-10">
      <div className="w-full max-w-xl rounded-xl border border-line bg-surface p-7 shadow-float animate-rise">
        <div className="mb-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <LogoMark size={24} />
            <Wordmark className="text-sm" />
          </div>
          <ol className="flex items-center gap-1.5" aria-label={t("onboarding.stepsAria")}>
            {visibleSteps.map(([idx, labelKey]) => {
              const active = idx === step;
              const passed = idx < step;
              return (
                <li
                  key={idx}
                  aria-current={active ? "step" : undefined}
                  className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] transition-colors ${
                    active
                      ? "bg-accent-soft font-medium text-accent-ink"
                      : passed
                        ? "text-ink"
                        : "text-muted"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      active || passed ? "bg-accent" : "bg-line-strong"
                    }`}
                  />
                  <span className="hidden sm:inline">{t(labelKey)}</span>
                </li>
              );
            })}
          </ol>
        </div>

        {step === 1 && (
          <div>
            <h1 className="font-serif text-2xl font-semibold tracking-tight text-ink">
              {t("onboarding.welcomeTitle")}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-muted">{t("onboarding.welcomeSubtitle")}</p>

            <div className="mt-6 flex justify-end">
              <Button type="button" variant="primary" size="md" icon={ArrowRight} onClick={() => setStep(2)}>
                {t("onboarding.startSetup")}
              </Button>
            </div>

            <div className="mt-6 border-t border-line pt-4">
              <DataDirControl compact />
            </div>
          </div>
        )}

        {step === 2 && (
          <div>
            <h2 className="font-serif text-xl font-semibold tracking-tight text-ink">
              {t("onboarding.step2Title")}
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-muted">{t("onboarding.step2Subtitle")}</p>

            <div className="mt-4">
              <NetworkProxyPanel
                compact
                autoProbe
                showSaveButton={false}
                initial={settings?.network.proxy}
                onDraftChange={handleProxyDraftChange}
              />
            </div>

            {proxyError != null && (
              <div className="mt-3 rounded-md border border-danger/20 bg-danger-soft px-3 py-2 text-xs text-danger">
                {messageText(proxyError)}
              </div>
            )}

            <div className="mt-6 flex items-center justify-between gap-2">
              <Button type="button" variant="ghost" size="sm" icon={ArrowLeft} onClick={() => setStep(1)}>
                {t("onboarding.prevStep")}
              </Button>
              <div className="flex items-center gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={() => setStep(3)}>
                  {t("onboarding.skipStep")}
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  loading={savingProxy}
                  onClick={() => void handleSaveNetworkAndContinue()}
                >
                  {t("onboarding.saveAndContinue")}
                </Button>
              </div>
            </div>
          </div>
        )}

        <Activity mode={step === 3 ? "visible" : "hidden"}>
          <StepModels
            settings={settings}
            onBack={() => setStep(2)}
            onOpenSettings={() => navigate("/settings")}
            onSaved={async () => {
              await load();
              setStep(hideMcpStep ? 5 : 4);
            }}
          />
        </Activity>

        {step === 4 && !hideMcpStep && (
          <div>
            <StepMcp />
            <div className="mt-6 flex items-center justify-between gap-2">
              <Button type="button" variant="ghost" size="sm" icon={ArrowLeft} onClick={() => setStep(3)}>
                {t("onboarding.prevStep")}
              </Button>
              <div className="flex items-center gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={() => setStep(5)}>
                  {t("onboarding.skipStep")}
                </Button>
                <Button type="button" variant="primary" size="md" icon={ArrowRight} onClick={() => setStep(5)}>
                  {t("onboarding.nextStep")}
                </Button>
              </div>
            </div>
          </div>
        )}

        {step === 5 && (
          <div>
            <StepZotero zoteroConfig={settings?.zotero} onConfigSaved={load} />
            <div className="mt-6 flex items-center justify-between gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                icon={ArrowLeft}
                onClick={() => setStep(hideMcpStep ? 3 : 4)}
              >
                {t("onboarding.prevStep")}
              </Button>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => navigate("/search", { replace: true })}
                >
                  {t("onboarding.skipStep")}
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  icon={ArrowRight}
                  onClick={() => navigate("/search", { replace: true })}
                >
                  {t("onboarding.startSearching")}
                </Button>
              </div>
            </div>
          </div>
        )}

        {step >= 3 && <LocalModelsProgress start className="mt-6 border-t border-line pt-4" />}
      </div>
    </div>
  );
}
