// Run after checking the original program. Synthetic nodes must never be
// visited again, in particular the evaluator and our own catch clauses.
export function instrument(ts, runtime, probes, sources) {
    return context => file => {
        const f = context.factory;
        const name = text => f.createUniqueName(text);
        const api = name("__debug");
        const path = file.fileName.slice("/project/".length);
        if (sources && !sources.has(path)) return file;
        const call = (method, ...args) => f.createCallExpression(
            f.createPropertyAccessExpression(api, method), undefined, args);
        const statement = (method, ...args) => f.createExpressionStatement(call(method, ...args));
        const bool = value => value ? f.createTrue() : f.createFalse();
        const block = statements => f.createBlock(statements, true);
        const declare = (id, value) => f.createVariableStatement(undefined,
            f.createVariableDeclarationList([f.createVariableDeclaration(
                id, undefined, undefined, value)], ts.NodeFlags.Const));
        let frame = name("__activation");

        function point(node, entry = false) {
            const offset = node.getStart(file);
            const {line, character} = file.getLineAndCharacterOfPosition(offset);
            const location = {path, line, column: character, offset, length: node.end - offset};
            probes.push(location);
            let handled = false;
            for (let child = node, parent = node.parent; parent && !ts.isFunctionLike(parent);
                child = parent, parent = parent.parent) {
                if (ts.isTryStatement(parent) && parent.tryBlock === child && parent.catchClause)
                    handled = true;
            }
            const source = name("__expression");
            const evaluate = f.createArrowFunction(undefined, undefined,
                [f.createParameterDeclaration(undefined, undefined, source)], undefined, undefined,
                f.createCallExpression(f.createIdentifier("eval"), undefined, [source]));
            return statement("point", frame, f.createObjectLiteralExpression(
                Object.entries(location).map(([key, value]) => f.createPropertyAssignment(key,
                    typeof value === "number" ? f.createNumericLiteral(value) : f.createStringLiteral(value)))
            ), bool(handled), evaluate, ...(entry ? [bool(true)] : []));
        }

        function guard(body, cleanup) {
            const error = name("__failure");
            return f.createTryStatement(body, f.createCatchClause(error, block([
                statement("failure", frame, error), f.createThrowStatement(error),
            ])), cleanup);
        }

        function eligible(node) {
            return !(ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) ||
                ts.isFunctionDeclaration(node) || ts.isImportDeclaration(node) ||
                ts.isExportDeclaration(node) || ts.isEmptyStatement(node) ||
                ts.isBlock(node) || ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Ambient);
        }

        function statements(nodes, top = false) {
            const result = [];
            for (const node of nodes) {
                const next = visit(node);
                if (eligible(node)) {
                    result.push(point(node));
                    // Module bindings must stay at module scope.
                    if (top && !ts.isDeclarationStatement(node) && !ts.isVariableStatement(node) &&
                        !ts.isExportAssignment(node)) {
                        result.push(guard(block([next])));
                        continue;
                    }
                }
                result.push(next);
            }
            return result;
        }

        function body(node, async) {
            const outer = frame;
            frame = name("__activation");
            const content = ts.isBlock(node) ? statements(node.statements)
                : [point(node), f.createReturnStatement(visit(node))];
            // A named declaration can be a breakpoint before the first
            // statement (even in an empty handler). Don't stop twice when
            // the first statement shares its line.
            const owner = node.parent;
            if (ts.isMethodDeclaration(owner) || ts.isFunctionDeclaration(owner)) {
                const header = owner.name ?? owner;
                const first = node.statements.find(eligible);
                const line = n => file.getLineAndCharacterOfPosition(n.getStart(file)).line;
                if (!first || line(first) !== line(header)) content.unshift(point(header, true));
            }
            const result = block([
                declare(frame, call("enter", bool(async))),
                guard(block(content), block([statement("leave", frame)])),
            ]);
            frame = outer;
            return result;
        }

        function visit(node) {
            if (ts.isFunctionLike(node) && node.body) {
                const async = ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Async;
                return ts.visitEachChild(node, child => child === node.body
                    ? body(child, async) : visit(child), context);
            }
            if (ts.isBlock(node)) return f.updateBlock(node, statements(node.statements));
            if (ts.isCaseClause(node))
                return f.updateCaseClause(node, visit(node.expression), statements(node.statements));
            if (ts.isDefaultClause(node))
                return f.updateDefaultClause(node, statements(node.statements));
            if (ts.isTryStatement(node) && node.finallyBlock) {
                // Catch between the protected region and cleanup, including
                // errors from an application catch or implicit VM throws.
                const inner = visit(node.tryBlock);
                const protectedBody = node.catchClause
                    ? block([f.createTryStatement(inner, visit(node.catchClause), undefined)]) : inner;
                const pending = name("__pending");
                return guard(protectedBody, block([
                    declare(pending, call("cleanup", frame)),
                    ...statements(node.finallyBlock.statements),
                    statement("cleaned", frame, pending),
                ]));
            }
            if (ts.isAwaitExpression(node)) {
                return call("resume", frame,
                    f.createAwaitExpression(call("suspend", frame, visit(node.expression))));
            }
            if (ts.isYieldExpression(node)) {
                return call("resume", frame, f.createYieldExpression(node.asteriskToken,
                    call("suspend", frame, ...(node.expression ? [visit(node.expression)] : []))));
            }
            return ts.visitEachChild(node, child => {
                if ((ts.isIfStatement(node) || ts.isIterationStatement(node, false)) &&
                    ts.isStatement(child) && !ts.isBlock(child))
                    return block(statements([child]));
                return visit(child);
            }, context);
        }

        const start = probes.length;
        const content = statements(file.statements, true);
        const lines = new Set(probes.slice(start).map(site => site.line));
        return f.updateSourceFile(file, [
            f.createImportDeclaration(undefined,
                f.createImportClause(false, undefined, f.createNamespaceImport(api)),
                f.createStringLiteral(runtime)),
            declare(frame, call("enter", bool(false), f.createStringLiteral(path),
                f.createArrayLiteralExpression([...lines].map(line => f.createNumericLiteral(line))))),
            ...content, statement("leave", frame),
        ]);
    };
}
