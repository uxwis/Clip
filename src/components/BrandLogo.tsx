import React from 'react';

interface BrandLogoProps {
  size?: number;
  className?: string;
}

/** Clip 品牌标识：圆角红底 + 白色几何图形（与桌面/安装包/托盘图标同一份矢量源） */
export const BrandLogo: React.FC<BrandLogoProps> = ({ size = 17, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 512 512"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <rect width="512" height="512" rx="100" fill="#DC4C58" />
    <rect x="240" y="87" width="112" height="112" fill="#FFFFFF" />
    <rect x="128" y="199" width="112" height="112" fill="#FFFFFF" />
    <rect x="240" y="311" width="112" height="112" fill="#FFFFFF" />
    <path d="M240 199L240 87L128 199L240 199Z" fill="#FFFFFF" />
  </svg>
);
