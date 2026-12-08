import type { BrandConfig } from "./config";

/* The contact block that rides in every tool reply, so an agent can always hand the person a human route. */

export interface ContactBlock {
  phone?: string;
  hotline?: string;
  email?: string;
  whatsapp?: string;
  hours?: string[];
  url: string;
}

export function contactBlock(b: BrandConfig): ContactBlock {
  const c = b.contact;
  const out: ContactBlock = { url: c.url };
  if (c.phone) out.phone = c.phone;
  if (c.hotline) out.hotline = c.hotline;
  if (c.email) out.email = c.email;
  if (c.whatsapp) out.whatsapp = c.whatsapp;
  if (c.hours?.length) out.hours = c.hours;
  return out;
}

export function contactLines(b: BrandConfig): string {
  const c = contactBlock(b);
  const parts = [c.phone && `phone ${c.phone}`, c.whatsapp && `WhatsApp ${c.whatsapp}`, c.email && `email ${c.email}`, c.hotline && `hotline ${c.hotline}`, `page ${c.url}`].filter(Boolean);
  return `Contact ${b.name}: ${parts.join(", ")}.`;
}
