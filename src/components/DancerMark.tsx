/** The studio's ballerina logo (same artwork as the app icon). */
export function DancerMark({ size = 40 }: { size?: number }) {
  return <img src="./icons/icon-192.png" width={size} height={size} alt="" aria-hidden className="dancer-mark" />;
}
