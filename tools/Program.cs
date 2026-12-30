using System.Text;
using System.Text.Json;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

// Only parse strings supplied by Trace. Never load the target's project, generators or binaries.
Console.InputEncoding = new UTF8Encoding(false);
Console.OutputEncoding = new UTF8Encoding(false);
var input = JsonSerializer.Deserialize<Request>(Console.In.ReadToEnd(), new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
var files = input.Files.ToDictionary(f => f.Path, f => CSharpSyntaxTree.ParseText(f.Text, path: f.Path));
var selected = new List<SyntaxNode>();
foreach (var file in input.Files.Where(f => f.Ranges is not null))
{
    var tree = files[file.Path];
    var nodes = tree.GetRoot().DescendantNodes().Where(n =>
        n is MethodDeclarationSyntax or PropertyDeclarationSyntax or TypeDeclarationSyntax
        or ConstructorDeclarationSyntax or LocalFunctionStatementSyntax or FieldDeclarationSyntax);
    foreach (var node in nodes)
    {
        var span = node.GetLocation().GetLineSpan();
        var first = span.StartLinePosition.Line + 1;
        var last = node is TypeDeclarationSyntax ? first : span.EndLinePosition.Line + 1;
        if (file.Ranges!.Any(r => first <= r[1] && last >= r[0]))
        {
            if (node is FieldDeclarationSyntax field) selected.AddRange(field.Declaration.Variables);
            else selected.Add(node);
        }
    }
}
var refs = new[] {typeof(object),typeof(Console),typeof(Enumerable)}
    .Select(t => t.Assembly.Location).Distinct().Select(path => MetadataReference.CreateFromFile(path));
var compilation = CSharpCompilation.Create("TraceSnapshot", files.Values, refs,
    new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary));
var declarations = new HashSet<ISymbol>(SymbolEqualityComparer.Default);
foreach (var node in selected)
{
    var symbol = compilation.GetSemanticModel(node.SyntaxTree).GetDeclaredSymbol(node);
    if (symbol is not null) declarations.Add(symbol.OriginalDefinition);
}
var result = new List<object>();
var names = declarations.Select(d => d.Name).ToHashSet();
foreach (var tree in files.Values)
{
    var model = compilation.GetSemanticModel(tree);
    foreach (var name in tree.GetRoot().DescendantNodes().OfType<SimpleNameSyntax>())
    {
        if (!names.Contains(name.Identifier.ValueText)) continue;
        var symbol = model.GetSymbolInfo(name).Symbol;
        if (symbol is IMethodSymbol method) symbol = method.ReducedFrom ?? method;
        if (symbol is null || !declarations.Contains(symbol.OriginalDefinition)) continue;
        var caller = name.Ancestors().OfType<BaseMethodDeclarationSyntax>().FirstOrDefault();
        result.Add(new {
            path = tree.FilePath,
            line = name.GetLocation().GetLineSpan().StartLinePosition.Line + 1,
            symbol = symbol.Name,
            context = caller is null ? null : model.GetDeclaredSymbol(caller)?.Name
        });
        if (result.Count >= 200) break;
    }
    if (result.Count >= 200) break;
}
Console.Write(JsonSerializer.Serialize(result));

record Request(SourceFile[] Files);
record SourceFile(string Path, string Text, int[][]? Ranges);
