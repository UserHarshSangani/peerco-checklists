"use client";

import { useLanguage } from "@/lib/i18n/language-context";
import { useOutletContext } from "../outlet-context";
import { TodayBoard } from "./today-board";

export default function TodayPage() {
  const { selectedOutlet } = useOutletContext();
  const { t } = useLanguage();
  if (!selectedOutlet) {
    return (
      <main className="flex flex-1 items-center justify-center p-6 text-center">
        <p className="text-muted">{t("team.today.chooseOutlet")}</p>
      </main>
    );
  }
  return <TodayBoard key={selectedOutlet.id} outletId={selectedOutlet.id} />;
}
