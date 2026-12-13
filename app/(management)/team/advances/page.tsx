"use client";

import { useLanguage } from "@/lib/i18n/language-context";
import { useOutletContext } from "../../outlet-context";
import { AdvancesBoard } from "./advances-board";

export default function TeamAdvancesPage() {
  const { selectedOutlet } = useOutletContext();
  const { t } = useLanguage();
  if (!selectedOutlet) {
    return (
      <main className="flex flex-1 items-center justify-center p-6 text-center">
        <p className="text-muted">{t("team.advance.chooseOutlet")}</p>
      </main>
    );
  }
  return <AdvancesBoard key={selectedOutlet.id} outletId={selectedOutlet.id} />;
}
