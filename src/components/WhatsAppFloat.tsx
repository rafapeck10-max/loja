import { WHATSAPP_URL } from "@/lib/constants";
import { trackWhatsAppClick } from "@/lib/analytics";
import { WhatsAppIcon } from "@/components/WhatsAppIcon";

export function WhatsAppFloat() {
  return (
    <a
      href={WHATSAPP_URL}
      target="_blank"
      rel="noreferrer"
      aria-label="Conversar no WhatsApp"
      onClick={() => trackWhatsAppClick({ source: "floating_button" })}
      className="fixed bottom-24 right-4 z-[1001] hidden h-12 w-12 items-center justify-center rounded-full bg-whatsapp text-white shadow-[0_6px_18px_rgba(37,211,102,0.28)] transition-transform duration-300 hover:scale-105 md:bottom-5 md:right-5 md:z-[1000] md:flex"
    >
      <WhatsAppIcon className="h-6 w-6" />
    </a>
  );
}
