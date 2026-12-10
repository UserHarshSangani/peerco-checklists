"use client";

import Link from "next/link";
import { useActionState } from "react";
import { login, type LoginErrorCode, type LoginState } from "./actions";
import { useLanguage } from "@/lib/i18n/language-context";
import type { TranslationKey } from "@/lib/i18n/translations";
import { APP_NAME, APP_SIGNOFF, APP_TAGLINE } from "@/lib/brand";
import { Button } from "@/components/ui/button";

const initialState: LoginState = { errorCode: null };

const ERROR_KEYS: Record<LoginErrorCode, TranslationKey> = {
  missing_credentials: "auth.enterCredentials",
  invalid_credentials: "auth.incorrectCredentials",
  no_profile: "auth.noProfile",
};

export default function LoginPage() {
  const [state, formAction, pending] = useActionState(login, initialState);
  const { t } = useLanguage();

  return (
    <main className="flex min-h-dvh flex-col bg-bg lg:flex-row">
      <div className="safe-top relative m-3 hidden flex-1 flex-col justify-between overflow-hidden rounded-3xl bg-sidebar bg-[radial-gradient(70%_60%_at_15%_10%,#2fa58c_0%,transparent_70%),radial-gradient(60%_50%_at_90%_100%,#0b3f37_0%,transparent_70%)] p-12 text-sidebar-fg shadow-[0_20px_50px_-20px_rgb(15_93_80/0.6)] lg:flex">
        <span className="font-serif text-3xl font-bold">PeerCo</span>
        <div>
          <span className="font-serif text-5xl font-bold">Daybook</span>
          <p className="mt-4 max-w-sm text-lg text-sidebar-fg/80">{APP_TAGLINE}</p>
        </div>
        <p className="font-hand text-2xl text-sidebar-fg/80">{APP_SIGNOFF}</p>
      </div>

      <div className="safe-bottom flex flex-1 items-center justify-center p-6">
        <form
          action={formAction}
          className="w-full max-w-sm rounded-3xl bg-surface p-6 shadow-sm sm:p-8 ring-1 ring-border"
        >
          <div className="mb-8 text-center lg:hidden">
            <span className="font-serif text-2xl font-bold text-text">PeerCo</span>
            <span className="ml-2 font-serif text-xl font-semibold text-muted">
              Daybook
            </span>
          </div>
          <h1 className="mb-6 hidden text-2xl font-semibold text-text lg:block">
            Sign in to {APP_NAME}
          </h1>

          <label
            htmlFor="email"
            className="mb-1 block text-sm font-medium text-muted"
          >
            {t("auth.email")}
          </label>
          <input
            id="email"
            type="email"
            name="email"
            required
            autoComplete="username"
            className="mb-4 w-full rounded-lg border border-border bg-bg px-4 py-3 text-base text-text focus:border-accent focus:outline-none"
          />

          <label
            htmlFor="password"
            className="mb-1 block text-sm font-medium text-muted"
          >
            {t("auth.password")}
          </label>
          <input
            id="password"
            type="password"
            name="password"
            required
            autoComplete="current-password"
            className="mb-4 w-full rounded-lg border border-border bg-bg px-4 py-3 text-base text-text focus:border-accent focus:outline-none"
          />

          {state.errorCode && (
            <p className="mb-4 text-sm font-medium text-danger">
              {t(ERROR_KEYS[state.errorCode])}
            </p>
          )}

          <Button type="submit" loading={pending} className="w-full">
            {pending ? t("auth.signingIn") : t("auth.signIn")}
          </Button>

          <Link
            href="/forgot-password"
            className="mt-4 block min-h-[44px] py-3 text-center text-sm font-medium text-accent hover:underline"
          >
            {t("auth.forgotLink")}
          </Link>
          <Link
            href="/staff-login"
            className="block min-h-[44px] rounded-lg py-3 text-center text-sm font-medium text-muted ring-1 ring-border hover:text-text"
          >
            {t("team.staffLogin.fromLogin")}
          </Link>
        </form>
      </div>
    </main>
  );
}
