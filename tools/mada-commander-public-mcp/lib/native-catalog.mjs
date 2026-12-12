const str=(maxLength,minLength=1)=>({type:"string",maxLength,minLength});
const file=str(240),source={relativeFile:file},output={...source,destination:file},directory={directory:file};
export const nativeOperations={
 software_build_inventory:["Inspect project build-system markers and source languages without executing build scripts.",directory],
 software_c_check:["Run a bounded C syntax check on a single source file using the locally authorized native compiler.",source],
 software_cpp_check:["Run a bounded C++ syntax check on a single source file using the locally authorized native compiler.",source],
 software_c_build:["Compile a single dependency-free C source file into a new native executable without running it.",output,"write"],
 software_cpp_build:["Compile a single dependency-free C++ source file into a new native executable without running it.",output,"write"],
 software_rust_check:["Compile a single Rust source file to metadata to check syntax and types without running it.",source],
 software_rust_build:["Compile a single dependency-free Rust source file into a new native executable without running it.",output,"write"],
 software_java_check:["Check a single Java source file using javac with annotation processing disabled.",source],
 software_java_build:["Compile a single Java source file and package its classes into a new runnable JAR without executing them.",{...output,mainClass:str(160)},"write"],
 software_wasm_build:["Compile freestanding single-file C source into a new WebAssembly module with exported functions.",output,"write"],
 software_python_check:["Parse Python source using the local interpreter AST parser without executing project code.",source],
 software_python_imports:["List static Python import statements using the AST parser without executing project code.",source],
 software_binary_info:["Inspect bounded native ELF, PE, Mach-O or WebAssembly file headers without executing the binary.",source],
 software_jar_info:["Inspect a JAR archive directory and class entries without extracting or executing classes.",source],
 system_memory_info:["Report local host memory and agent memory usage without inspecting other processes.",{}],
 system_cpu_info:["Report local CPU architecture, logical processor count and available parallelism.",{}],
 system_disk_usage:["Report total and available capacity of the filesystem containing the registered project directory.",directory],
 system_shell_inventory:["Discover native shell executable availability for the paired operating system without executing shell commands.",{}]
};
