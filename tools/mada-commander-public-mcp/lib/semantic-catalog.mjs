const str=(maxLength,minLength=1)=>({type:"string",maxLength,minLength});
const num=(minimum,maximum)=>({type:"integer",minimum,maximum});
const source={relativeFile:str(240)};
const at={...source,line:num(1,1000000),column:num(1,1000000)};
const limited={...source,limit:num(1,50)};
const atLimited={...at,limit:num(1,50)};
export const semanticOperations={
 code_parse:["Parse JavaScript or TypeScript into an AST and report syntax diagnostics and node counts.",source],
 code_outline:["Return a bounded TypeScript language-service document symbol outline.",limited],
 code_imports:["Inspect static imports, exports and literal dynamic imports using the TypeScript AST.",limited],
 go_to_definition:["Resolve an actual TypeScript or JavaScript definition at a one-based source position.",atLimited],
 semantic_references:["Find semantic references using TypeScript symbol resolution, not text matching.",atLimited],
 code_hover:["Return bounded TypeScript type and documentation information at a source position.",at],
 code_diagnostics:["Compute syntactic and semantic TypeScript diagnostics in the bounded project snapshot.",limited],
 code_completions:["Return TypeScript language-service completion suggestions at a source position.",atLimited],
 code_signature_help:["Return available TypeScript call signatures and active parameter information.",atLimited],
 code_rename_preview:["Preview semantic rename locations without editing any source files.",{...atLimited,newName:str(80)}],
 code_format_preview:["Preview TypeScript formatting text edits without modifying source.",limited],
 code_implementation:["Resolve implementation locations for the selected TypeScript symbol.",atLimited],
 code_type_definition:["Resolve the selected symbol's TypeScript type definition.",atLimited],
 code_call_hierarchy:["Inspect incoming and outgoing TypeScript call hierarchy relationships.",atLimited],
 code_unused_symbols:["Report TypeScript diagnostics for unused locals, parameters and imports.",limited],
 code_dependency_graph:["Resolve bounded local source import relationships using TypeScript module resolution.",limited],
 code_complexity:["Compute AST-based branch counts and approximate cyclomatic complexity per function.",limited],
 code_export_symbols:["Inspect actual exported module symbols and their TypeScript types.",limited],
 code_fix_preview:["Preview TypeScript code fixes for diagnostics at a source position without applying edits.",atLimited],
 code_document_highlights:["Return semantic read/write/reference highlight locations in the selected document.",atLimited]
};
