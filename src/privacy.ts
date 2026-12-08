import type { BrandConfig } from "./config";

/* The privacy block that rides in every tool reply, and the notice shown at the prepare step. */

export interface PrivacyBlock {
  notice: string;
  policy_url: string;
  agents_data_url: string;
  data_controller: string;
  retention: string;
  contact_for_data: string;
}

export function privacyBlock(b: BrandConfig): PrivacyBlock {
  return {
    notice: `${b.entity} uses what you share here only to answer you and run your request. It is not sold and not used for advertising.`,
    policy_url: b.privacyUrl,
    agents_data_url: b.agentsDataUrl,
    data_controller: b.entity,
    retention: b.retention,
    contact_for_data: b.dpoEmail ?? b.contact.email ?? b.contact.url,
  };
}

/** The notice the person must see before they agree to share details. `shared` lists the fields that leave the chat. */
export function consentNotice(b: BrandConfig, shared: string[], purpose: string): string {
  const list = shared.length > 1 ? `${shared.slice(0, -1).join(", ")} and ${shared[shared.length - 1]}` : shared[0] ?? "your details";
  return (
    `Sharing ${list} with ${b.entity} to ${purpose}. ` +
    `It is kept for ${b.retention}, never sold, and handled by ${b.processors.join(", ")}. ` +
    `Policy: ${b.privacyUrl}. AI agents and your data: ${b.agentsDataUrl}.`
  );
}

export function privacyLines(b: BrandConfig): string {
  return `Privacy: ${b.privacyUrl} (AI agents and your data: ${b.agentsDataUrl}).`;
}
