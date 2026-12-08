// input: s = "()[]{}"
// input: s = "(]"
// input: s = "([)]"
// input: s = "{[]}"
// expected: true
// expected: false
// expected: false
// expected: true
class Solution {
public:
    bool isValid(string s) {
        stack<char> st;
        for (char c : s) {
            if (c == '(' || c == '[' || c == '{') {
                st.push(c);
            } else {
                if (st.empty()) return false;
                char open = st.top();
                st.pop();
                if ((c == ')' && open != '(') || (c == ']' && open != '[') || (c == '}' && open != '{')) return false;
            }
        }
        return st.empty();
    }
};
