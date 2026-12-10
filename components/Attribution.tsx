export default function Attribution({ at }: { at?: string }) {
  return (
    <p className="attribution">
      Data provided by{" "}
      <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">
        CoinGecko
      </a>
      {at ? ` · fetched ${new Date(at).toLocaleString()}` : ""}
    </p>
  );
}
