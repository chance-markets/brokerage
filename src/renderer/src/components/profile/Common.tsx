import { useState, type ReactNode } from "react";
import { useProfile } from "./ProfileProvider";
import { IconBack, IconCheck, IconCopy } from "@/components/kit/house-icons";
import { useToast } from "@/components/providers/ToastProvider";

export function Heading({ title, back, action, tag }: { title: string; back?: () => void; action?: ReactNode; tag?: ReactNode }) {
  return (
    <div className="heading hrow">
      <div className="flow">
        {back && <button type="button" className="ibtn plain back" aria-label="Back" onClick={back}><IconBack size={20} /></button>}
        <h1 className="htext">{title}</h1>
        {tag}
      </div>
      {action}
    </div>
  );
}

export function Summary({ title, detail }: { title: string; detail: string }) {
  return <span className="summary"><span className="txt-main">{title}</span><span className="txt-sm">{detail}</span></span>;
}

export function CopyLink({ path, name, className = "small" }: { path: string; name: string; className?: string }) {
  const toast = useToast();
  const { siteOrigin } = useProfile();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const url = new URL(path, siteOrigin).href;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast({ title: "Couldn’t copy the link", body: "Select the link and copy it manually." });
    }
  };
  return <button type="button" className={"pbtn " + className} onClick={copy} aria-label={copied ? "Link copied" : "Copy " + name} aria-live="polite">
    {copied ? <IconCheck size={16}/> : <IconCopy size={16}/>} {copied ? "Copied" : "Copy link"}
  </button>;
}
