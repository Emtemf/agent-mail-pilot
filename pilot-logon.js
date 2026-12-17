// Windows Script Host starts the existing profile without a console window.
var args = WScript.Arguments;
function pathArg(index) {
    var path = args.Item(index);
    if (/["%]/.test(path)) WScript.Quit(2);
    return '"' + path + '"';
}
var command = pathArg(0) + ' ' + pathArg(1) + ' start --home ' + pathArg(2);
WScript.Quit(new ActiveXObject('WScript.Shell').Run(command, 0, true));
