/**
 * Modern SaaS geometric emblem for INNOVEXA using the #635BFF / #F3F0FF system.
 */
export default function BrandLogo() {
  return (
    <svg
      className="auth-brand-logo"
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
    >
      <rect width="40" height="40" rx="10" fill="#635BFF" />
      <path
        d="M12.5 13.5c0-.83.67-1.5 1.5-1.5h5v16h-5c-.83 0-1.5-.67-1.5-1.5v-13Z"
        stroke="#FFFFFF"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path
        d="M27.5 13.5c0-.83-.67-1.5-1.5-1.5h-5v16h5c.83 0 1.5-.67 1.5-1.5v-13Z"
        stroke="#E0E7FF"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <circle cx="25.5" cy="15" r="1.75" fill="#F3F0FF" />
    </svg>
  );
}
