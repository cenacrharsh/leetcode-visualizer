// input: s = "abbaca"
// input: s = "azxxzy"
// expected: "ca"
// expected: "ay"
class Solution {
public:
    string removeDuplicates(string s) {
        string st;  // used as a stack: push_back / pop_back / back
        for (char c : s) {
            if (!st.empty() && st.back() == c) st.pop_back();
            else st.push_back(c);
        }
        return st;
    }
};
