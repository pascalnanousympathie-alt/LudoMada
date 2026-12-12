const str=(maxLength,minLength=1)=>({type:"string",maxLength,minLength});
const num=(minimum,maximum)=>({type:"integer",minimum,maximum});
const file=str(240),source={relativeFile:file},directory={directory:file},limit={limit:num(1,100)};
export const androidOperations={
 android_sdk_status:["Discover installed Android platforms, build tools and Java executable availability on the paired agent.",{}],
 android_project_create:["Create a new minimal Java Android application source project without overwriting files or installing dependencies.",{...directory,packageName:str(100),appName:str(60)},"write"],
 android_project_analyze:["Inventory Android manifests, Java and Kotlin sources, resource modules and project build markers.",directory],
 android_manifest_info:["Parse a bounded Android source manifest using an XML parser and report package, versions and components.",source],
 android_manifest_security:["Review declared Android manifest permissions and explicit exported, debug, cleartext and backup settings.",source],
 android_resource_inventory:["Inventory Android resource categories and filenames in a bounded project tree.",{...directory,...limit}],
 android_gradle_inventory:["Inspect static Gradle build markers and wrapper version without executing Gradle or project scripts.",directory],
 android_apk_info:["Read APK package, version and SDK metadata using the local Android packaging tool.",source],
 android_apk_contents:["Inspect APK ZIP directory entries, DEX files and resource counts without extracting archive contents.",{...source,...limit}],
 android_apk_verify:["Verify an APK signature using the local Android SDK signing tool; no private signing material is returned.",source],
 android_aab_info:["Inspect Android App Bundle archive module layout without extracting or publishing the bundle.",{...source,...limit}],
 android_build_apk:["Compile a bounded dependency-free Java Android source project into a new APK using installed SDK tools. No install or release.",{...directory,destination:file,signing:{...str(24),enum:["unsigned","ephemeral_debug"]}},"write"]
};
