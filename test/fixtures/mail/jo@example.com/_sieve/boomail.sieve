require ["fileinto", "mailbox"];

# rule: FSB list
if header :contains "list-id" "fsb.lists.example.org" {
  fileinto :create "Lists.FSB";
  stop;
}

# rule: IEEE
if address :domain :is "from" "ieee.example.org" {
  fileinto "Lists.IEEE";
  stop;
}

# rule: spam
if header :is "x-spam-flag" "YES" {
  fileinto "Spam";
  stop;
}
