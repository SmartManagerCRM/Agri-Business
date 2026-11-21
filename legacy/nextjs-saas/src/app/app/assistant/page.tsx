import { requireModule } from "@/lib/auth";
import { PageHeader, Alert } from "@/components/ui";
import { AssistantChat } from "@/components/AssistantChat";
import { getT } from "@/lib/i18n/server";

export default async function AssistantPage() {
  await requireModule("assistant"); const t = await getT();
  const ai = !!process.env.ANTHROPIC_API_KEY;
  return (
    <>
      <PageHeader title="AI business assistant" subtitle={ai ? t("AI mode is enabled: language understanding by Claude, numbers from your database.") : t("Running in built-in mode (no external AI service configured).")} />
      <div className="mb-3"><Alert tone="info">{t("The assistant is read-only: it retrieves authorized data and can never modify stock or financial records.")}</Alert></div>
      <AssistantChat examples={["How many tons of apples do I currently have?", "Where are my pomegranates stored?", "What is the current acquisition cost of my oranges?", "Which products have the highest potential margins?", "Show me all purchase lots older than 30 days.", "What will be my profit if I sell all my dates at 5 TND/kg?", "Which products require immediate attention?"]} />
    </>
  );
}
