export default function TxStatus({ status }: { status: { state: string; msg?: string; sig?: string } }) {
  if (status.state === "idle") return null;
  return (
    <p className={`tx ${status.state}`} role="status" aria-live="polite">
      {status.msg}{" "}
      {status.sig && (
        <a href={`https://solscan.io/tx/${status.sig}`} target="_blank" rel="noreferrer">
          View on Solscan
        </a>
      )}
    </p>
  );
}
