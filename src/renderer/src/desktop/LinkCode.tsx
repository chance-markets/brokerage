/**
 * The code that connects this computer, as the site asks for it, and a press that copies it for pasting there. And
 * what connecting brings, said once it's done.
 */
import { useEffect, useState } from "react";
import { IconCheck, IconCopy } from "@/components/kit/house-icons";

/** Connected: the account's agents think on this computer's AI plans while it's on, on the web and the phone too. */
export const OWN_AI_NEWS = "Your web and phone chats now run on this computer's AI plans while it's on.";

export function LinkCode({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <div className="ob-code-box">
      <p className="ob-code" aria-label={`Code ${code.split("").join(" ")}`}>{code}</p>
      <button type="button" className="text-action ob-copy" onClick={() => void navigator.clipboard?.writeText(code).then(() => setCopied(true), () => undefined)}>
        {copied ? <IconCheck /> : <IconCopy />}
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}
