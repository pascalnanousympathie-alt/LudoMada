const str=(maxLength,minLength=1)=>({type:"string",maxLength,minLength});
const file=str(240),source={relativeFile:file},directory={directory:file},site={...directory,...source};
export const webOperations={
 web_html_validate:["Parse bounded HTML with the HTML5 parser and report syntax errors and duplicate IDs.",source],
 web_link_check:["Check local HTML hyperlinks and internal anchors against a bounded workspace site inventory. No external network requests.",site],
 web_asset_check:["Check local HTML resource references against the workspace site inventory. External and unsupported references are counted, not fetched.",site],
 web_seo_audit:["Inspect static document title, meta descriptions, heading structure and metadata presence.",source],
 web_accessibility_audit:["Inspect static image alternatives, language, form labels and control names. Not full WCAG certification.",source],
 web_bundle_inventory:["Measure eligible static site files and sizes, excluding linked and protected paths.",directory],
 web_route_inventory:["Discover actual static HTML page routes within the selected workspace directory.",directory],
 web_manifest_info:["Parse a bounded JSON web app manifest and inspect its app metadata and declared icon entries.",source],
 web_headers_audit:["Inspect security header declarations in local Vercel JSON or Cloudflare Pages _headers configuration.",source],
 cloud_config_inventory:["Discover recognized local hosting configuration files for Vercel, Cloudflare, Railway, Render and containers.",directory],
 cloud_config_validate:["Parse a local Vercel, Wrangler or Railway JSON config and report selected structure checks without returning environment values.",{...source,provider:{...str(16),enum:["vercel","cloudflare","railway"]}}],
 web_site_package:["Package approved static website assets into a new ZIP with verified SHA-256. No network access or deployment.",{...directory,destination:file},"write"]
};
